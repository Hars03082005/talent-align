"""Collect employer-supplied vacancies from Greenhouse public JSON boards."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from html import unescape
from functools import lru_cache
from pathlib import Path
import hashlib
import json
import logging
import re
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from sqlalchemy.orm import Session

from backend import db_repository as repo
from backend.data_loader import load_role_catalog
from backend.db_models import JobListing

logger = logging.getLogger(__name__)
ROOT = Path(__file__).resolve().parents[2]
BOARD_FILE = ROOT / "config" / "employer_boards.json"
BOARDS = json.loads(BOARD_FILE.read_text(encoding="utf-8"))
TECHNICAL_TITLE = re.compile(r"\b(software|engineer|developer|data scientist|data analyst|architect|security|devops|qa|machine learning|internship)", re.I)
NON_TECHNICAL_TITLE = re.compile(r"\b(sales|accountant|recruit|marketing|facilities|legal)\b", re.I)
REQUIREMENTS = re.compile(r"^(?:(?:minimum|basic|required|essential|technical|preferred|desired)\s+)?(?:qualifications|requirements|skills)\b|^what (?:you(?:'ll| will) (?:bring|need)|we(?:'re| are) looking for)", re.I)
PREFERRED = re.compile(r"\b(preferred|desired|bonus|nice[- ]to[- ]have)\b", re.I)
OTHER_SECTION = re.compile(r"^(benefits|compensation|salary|about (us|the company)|responsibilities|what you(?:'ll| will) do|equal opportunity|perks)\b", re.I)

def generate_content_hash(company: str, title: str, location: str) -> str:
    """Generate deterministic SHA-256 content hash for deduplication."""
    norm = f"{company.strip().lower()}|{title.strip().lower()}|{location.strip().lower()}"
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()


@lru_cache(maxsize=1)
def skill_patterns():
    catalog = ROOT / "frontend/src/workspace/catalog.generated.json"
    vocabulary = json.loads(catalog.read_text(encoding="utf-8"))["vocabulary"]
    return [
        (re.compile(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", re.I), name)
        for alias, name in vocabulary.items() if len(alias) > 2 or alias in ("c++", "c#")
    ]


def extract_skills_from_text(text):
    return list(dict.fromkeys(name for pattern, name in skill_patterns() if pattern.search(text)))


def listing_record(row, board, roles):
    title = (row.get("title") or "").strip()
    source_url = row.get("absolute_url") or ""
    if (not row.get("id") or not TECHNICAL_TITLE.search(title) or NON_TECHNICAL_TITLE.search(title)
            or urlparse(source_url).scheme != "https" or not urlparse(source_url).netloc):
        return None

    html = unescape(unescape(row.get("content") or ""))
    html = re.sub(r"<(script|style)\b[^>]*>.*?</\1>", "", html, flags=re.I | re.S)
    html = re.sub(r"<br\s*/?>|</(?:p|li|h[1-6]|div|section|ul|ol)>", "\n", html, flags=re.I)
    lines = [" ".join(line.split()) for line in re.sub(r"<[^>]*>", " ", html).splitlines()]
    sections = {"required": [], "preferred": []}
    section = None
    for line in filter(None, lines):
        if OTHER_SECTION.search(line):
            section = None
        elif REQUIREMENTS.search(line) or (len(line) < 60 and PREFERRED.search(line)):
            section = "preferred" if PREFERRED.search(line) else "required"
            if ":" in line:
                sections[section].append(line.split(":", 1)[1])
        elif section:
            sections["preferred" if PREFERRED.search(line) else section].append(line)
    required = extract_skills_from_text(" ".join(sections["required"]))
    preferred = [skill for skill in extract_skills_from_text(" ".join(sections["preferred"])) if skill not in required]
    location = (row.get("location") or {}).get("name") or "Unspecified"
    header = f"{title} {location}"
    work_mode = next((label for pattern, label in [
        (r"\bhybrid\b", "Hybrid"), (r"\bremote\b", "Remote"), (r"\bon[- ]?site|\bin-office", "On-site"),
    ] if re.search(pattern, header, re.I)), "Unspecified")
    experience = next((label for pattern, label in [
        (r"\b(intern|internship|junior|entry[- ]level|new grad|engineer i)\b", "Entry Level"),
        (r"\b(staff|principal|lead|director|manager)\b", "Lead / Principal"),
        (r"\b(senior|sr|engineer iii)\b", "Senior Level"),
        (r"\b(engineer ii|mid[- ]level)\b", "Mid Level"),
    ] if re.search(pattern, title, re.I)), "Unspecified")
    role_id = next((role["role_id"] for role in roles if re.search(
        r"(?<!\w)" + re.escape(role["role_name"]) + r"(?!\w)", title, re.I
    )), None)
    try:
        posted = datetime.fromisoformat((row.get("first_published") or row.get("updated_at") or "").replace("Z", "+00:00"))
    except ValueError:
        posted = None
    return {
        "source": f"Greenhouse-{board['token']}", "source_job_id": str(row["id"]),
        "title": title, "company": board["company"], "location": location, "source_url": source_url,
        "work_mode": work_mode, "experience_level": experience, "canonical_role_id": role_id,
        "required_skills": required, "preferred_skills": preferred,
        "description": "\n".join(filter(None, lines)), "posted_at": posted,
    }


def fetch_greenhouse_jobs(board):
    url = f"https://boards-api.greenhouse.io/v1/boards/{board['token']}/jobs?content=true"
    request = Request(url, headers={"User-Agent": "TalentAlign/2.0", "Accept": "application/json"})
    with urlopen(request, timeout=8) as response:
        rows = json.load(response)["jobs"]
    if not isinstance(rows, list):
        raise ValueError("Invalid Greenhouse response")
    roles = sorted(load_role_catalog(), key=lambda role: len(role["role_name"]), reverse=True)
    return [record for row in rows if (record := listing_record(row, board, roles))]


def run_job_collection(db: Session):
    # Keep old application records, but stop recommending previous demo and synthetic records.
    obsolete = ["SeedDataset", "Greenhouse-cloudflare", "Adzuna 2025"]
    db.query(JobListing).filter(JobListing.source.in_(obsolete)).update({"is_active": 0})
    db.commit()

    fetched = inserted = 0
    unavailable = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [(board, pool.submit(fetch_greenhouse_jobs, board)) for board in BOARDS]
        for board, future in futures:
            source = f"Greenhouse-{board['token']}"
            try:
                records = future.result()
            except (OSError, ValueError, KeyError, TypeError) as exc:
                unavailable.append(board["company"])
                repo.log_job_collection_run(db, source, 0, 0, "error", str(exc))
                continue
            seen = {record["source_job_id"] for record in records}
            new_count = 0
            for record in records:
                record["content_hash"] = generate_content_hash(source, record["source_job_id"], "")
                _, created = repo.upsert_job_listing(db, record, commit=False)
                new_count += int(created)

            expired = db.query(JobListing).filter(JobListing.source == source)
            if seen:
                expired = expired.filter(JobListing.source_job_id.not_in(seen))
            expired.update({"is_active": 0})
            repo.log_job_collection_run(db, source, len(records), new_count)
            fetched += len(records)
            inserted += new_count

    status = "error" if len(unavailable) == len(BOARDS) else ("partial" if unavailable else "success")
    return {"status": status, "jobs_fetched": fetched, "jobs_inserted": inserted, "unavailable": unavailable}
