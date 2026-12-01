"""
backend/services/job_service.py
===============================
Manages authentic job listings, ingestion from authorized job data feeds (Adzuna 2025),
normalization, skill extraction, search, filtering, and retrieval.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import pandas as pd
from sqlalchemy import desc, func, or_
from sqlalchemy.orm import Session

from backend.db_models import JobListing, SavedJob, User, utc_now

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parents[2]
ADZUNA_CSV_PATH = BASE_DIR / "data" / "raw" / "adzuna_global_job_listings_2025.csv"
SKILLS_CSV_PATH = BASE_DIR / "data" / "role_skill_intelligence.csv"

# Pre-compiled common skill synonyms for normalization
SKILL_ALIASES = {
    "react.js": "React",
    "reactjs": "React",
    "react": "React",
    "node.js": "Node.js",
    "nodejs": "Node.js",
    "node": "Node.js",
    "vue.js": "Vue.js",
    "vuejs": "Vue.js",
    "py": "Python",
    "python3": "Python",
    "k8s": "Kubernetes",
    "kube": "Kubernetes",
    "aws cloud": "AWS",
    "amazon web services": "AWS",
    "azure cloud": "Microsoft Azure",
    "gcp": "Google Cloud",
    "google cloud platform": "Google Cloud",
    "postgres": "PostgreSQL",
    "postgresql": "PostgreSQL",
    "mongo": "MongoDB",
    "mongodb": "MongoDB",
    "ts": "TypeScript",
    "js": "JavaScript",
    "golang": "Go",
    "c#": "C#",
    "c++": "C++",
    "ci/cd": "CI/CD",
    "cicd": "CI/CD",
    "machine learning": "Machine Learning",
    "ml": "Machine Learning",
    "deep learning": "Deep Learning",
    "ai": "Artificial Intelligence",
    "artificial intelligence": "Artificial Intelligence",
    "nlp": "Natural Language Processing",
    "genai": "Generative AI",
    "generative ai": "Generative AI",
    "llm": "LLMs",
    "llms": "LLMs",
    "docker": "Docker",
    "terraform": "Terraform",
    "ansible": "Ansible",
    "graphql": "GraphQL",
    "rest api": "REST APIs",
    "restful": "REST APIs",
    "linux": "Linux",
    "sql": "SQL",
    "nosql": "NoSQL",
    "redis": "Redis",
    "kafka": "Kafka",
    "spark": "Apache Spark",
    "pyspark": "PySpark",
}

_KNOWN_SKILLS_CACHE: Optional[Set[str]] = None


def get_known_skills() -> Set[str]:
    """Load known skills vocabulary from role_skill_intelligence.csv."""
    global _KNOWN_SKILLS_CACHE
    if _KNOWN_SKILLS_CACHE is not None:
        return _KNOWN_SKILLS_CACHE

    skills = set()
    if SKILLS_CSV_PATH.exists():
        try:
            df = pd.read_csv(SKILLS_CSV_PATH)
            if "skill" in df.columns:
                skills.update(df["skill"].dropna().astype(str).tolist())
        except Exception as e:
            logger.warning(f"Failed to load skills from {SKILLS_CSV_PATH}: {e}")

    # Add default core skills
    for alias_target in SKILL_ALIASES.values():
        skills.add(alias_target)

    _KNOWN_SKILLS_CACHE = skills
    return _KNOWN_SKILLS_CACHE


def extract_skills_from_text(text: str) -> List[str]:
    """
    Extract technical skills from text using boundary-aware regex matching
    against the known IT skill taxonomy and alias dictionary.
    """
    if not text:
        return []

    lower_text = " " + text.lower() + " "
    matched_skills = set()

    # Check aliases first
    for alias, standard in SKILL_ALIASES.items():
        # Match word boundaries: handle special characters like C++, C#, .js
        pattern = r"(?<!\w)" + re.escape(alias) + r"(?!\w)"
        if re.search(pattern, lower_text):
            matched_skills.add(standard)

    # Check known skills taxonomy
    for skill in get_known_skills():
        if len(skill) <= 2 and skill not in ["Go", "R", "C#", "C++", "AI", "ML"]:
            continue
        pattern = r"(?<!\w)" + re.escape(skill.lower()) + r"(?!\w)"
        if re.search(pattern, lower_text):
            matched_skills.add(skill)

    return sorted(matched_skills)


def infer_location_type(title: str, description: str, location_display: str) -> str:
    """Determine whether a role is remote, hybrid, or onsite."""
    combined = f"{title} {description} {location_display}".lower()
    if "remote" in combined or "work from home" in combined or "wfh" in combined:
        return "remote"
    if "hybrid" in combined or "flexible" in combined:
        return "hybrid"
    return "onsite"


def infer_experience_level(title: str, description: str) -> Tuple[str, float, float]:
    """Infer experience level (Entry, Mid, Senior, Lead) and min/max years."""
    combined = f"{title} {description}".lower()

    if any(k in combined for k in ["intern", "graduate", "junior", "entry level", "entry-level", "associate", "trainee", "fresher"]):
        return "Entry Level", 0.0, 2.0
    if any(k in combined for k in ["lead", "principal", "staff", "director", "architect", "head of", "manager", "vp"]):
        return "Lead / Principal", 7.0, 15.0
    if any(k in combined for k in ["senior", "sr.", "sr ", "lead", "advanced", "expert"]):
        return "Senior Level", 4.0, 8.0

    # Default to Mid Level
    return "Mid Level", 2.0, 5.0


def normalize_job_title(title: str) -> str:
    """Normalize raw job titles to clean standard industry titles."""
    clean = title.strip()
    # Strip common prefixes like 'Sr.', 'Senior', 'Staff', 'Lead' for canonical matching
    clean = re.sub(r"^(Senior|Sr\.|Staff|Lead|Principal|Junior|Jr\.|Associate)\s+", "", clean, flags=re.IGNORECASE)
    clean = re.sub(r"\s*-\s*(3D|Remote|Contract|Full Time|Permanent).*$", "", clean, flags=re.IGNORECASE)
    clean = re.sub(r"\s+(I|II|III|IV|V)$", "", clean)
    clean = clean.strip()
    return clean if clean else title


def ensure_jobs_ingested(db: Session, max_jobs: int = 2000) -> int:
    """
    Ingest authentic IT job listings from Adzuna CSV into SQLite database.
    Ensures idempotency: skips ingestion if job_listings table is already populated.
    """
    current_count = db.query(JobListing).count()
    if current_count >= 500:
        logger.info(f"Database already contains {current_count} active job listings.")
        return current_count

    if not ADZUNA_CSV_PATH.exists():
        logger.error(f"Adzuna CSV file not found at: {ADZUNA_CSV_PATH}")
        return current_count

    logger.info(f"Starting ingestion of real IT jobs from: {ADZUNA_CSV_PATH}")
    try:
        df = pd.read_csv(ADZUNA_CSV_PATH)
        # Filter IT jobs or tech-related postings
        if "category_label" in df.columns:
            it_mask = df["category_label"].str.contains("IT", case=False, na=False)
            df_it = df[it_mask].copy()
            if len(df_it) < 500:
                df_it = df.copy()
        else:
            df_it = df.copy()

        df_it = df_it.head(max_jobs)
        ingested = 0

        for _, row in df_it.iterrows():
            ext_id = str(row.get("job_id", ""))
            title = str(row.get("title", "Software Engineer")).strip()
            company = str(row.get("company", "Tech Enterprise")).strip()
            desc = str(row.get("description", ""))
            location = str(row.get("location_display", "Remote, Global")).strip()
            redirect_url = str(row.get("redirect_url", "https://www.adzuna.com"))
            created = row.get("created")

            # Parse posted_at timestamp
            try:
                posted_at = datetime.fromisoformat(str(created).replace("Z", "+00:00")) if pd.notna(created) else utc_now()
            except Exception:
                posted_at = utc_now()

            # Infer attributes
            norm_title = normalize_job_title(title)
            loc_type = infer_location_type(title, desc, location)
            exp_level, exp_min, exp_max = infer_experience_level(title, desc)

            # Extract technical skills
            skills = extract_skills_from_text(f"{title} {desc}")
            req_skills = skills[:max(3, int(len(skills) * 0.7))]
            pref_skills = skills[len(req_skills):]

            sal_min = float(row["salary_min"]) if pd.notna(row.get("salary_min")) else None
            sal_max = float(row["salary_max"]) if pd.notna(row.get("salary_max")) else None
            sal_pred = int(row.get("salary_is_predicted", 0)) if pd.notna(row.get("salary_is_predicted")) else 0

            job = JobListing(
                external_id=ext_id,
                title=title,
                normalized_title=norm_title,
                company=company,
                location=location,
                location_type=loc_type,
                description=desc,
                required_skills=json.dumps(req_skills),
                preferred_skills=json.dumps(pref_skills),
                experience_min=exp_min,
                experience_max=exp_max,
                experience_level=exp_level,
                salary_min=sal_min,
                salary_max=sal_max,
                currency="USD",
                salary_is_predicted=sal_pred,
                employment_type="Full-time",
                category="IT Jobs",
                source="Adzuna 2025",
                application_url=redirect_url,
                posted_at=posted_at,
                last_verified_at=utc_now(),
                is_active=1,
            )
            db.add(job)
            ingested += 1

        db.commit()
        logger.info(f"Successfully ingested {ingested} authentic IT job listings.")
        return ingested
    except Exception as e:
        db.rollback()
        logger.error(f"Error during job ingestion: {e}", exc_info=True)
        return db.query(JobListing).count()


def search_jobs(
    db: Session,
    query: Optional[str] = None,
    location: Optional[str] = None,
    location_type: Optional[str] = None,
    experience_level: Optional[str] = None,
    min_salary: Optional[float] = None,
    skills: Optional[List[str]] = None,
    sort_by: str = "date",
    page: int = 1,
    page_size: int = 20,
) -> Tuple[List[JobListing], int]:
    """
    Search and filter job listings with pagination.
    Returns (list of JobListing records, total count).
    """

    q = db.query(JobListing).filter(JobListing.is_active == 1, JobListing.source.like("Greenhouse-%"), JobListing.source != "Greenhouse-cloudflare")

    # Keyword search across title, normalized title, company, description
    if query:
        q_term = f"%{query.strip()}%"
        q = q.filter(
            or_(
                JobListing.title.ilike(q_term),
                JobListing.normalized_title.ilike(q_term),
                JobListing.company.ilike(q_term),
                JobListing.description.ilike(q_term),
            )
        )

    # Location search
    if location:
        q = q.filter(JobListing.location.ilike(f"%{location.strip()}%"))

    # Location type (remote, hybrid, onsite)
    if location_type and location_type.lower() != "all":
        q = q.filter(JobListing.location_type == location_type.lower())

    # Experience level
    if experience_level and experience_level.lower() != "all":
        q = q.filter(JobListing.experience_level.ilike(f"%{experience_level.strip()}%"))

    # Min salary
    if min_salary and min_salary > 0:
        q = q.filter(
            or_(
                JobListing.salary_max >= min_salary,
                JobListing.salary_min >= min_salary,
            )
        )

    # Specific skills filter
    if skills:
        for s in skills:
            q = q.filter(JobListing.required_skills.ilike(f"%{s.strip()}%"))

    total = q.count()

    # Sorting
    if sort_by == "salary":
        q = q.order_by(desc(JobListing.salary_max), desc(JobListing.salary_min))
    elif sort_by == "relevance" and query:
        # Prioritize title match
        q = q.order_by(
            desc(JobListing.title.ilike(f"%{query.strip()}%")),
            desc(JobListing.posted_at),
        )
    else:  # default: date posted
        q = q.order_by(desc(JobListing.posted_at))

    # Pagination
    offset = max(0, (page - 1) * page_size)
    jobs = q.offset(offset).limit(page_size).all()

    return jobs, total


def get_job_by_id(db: Session, job_id: str) -> Optional[JobListing]:
    """Retrieve a single job listing by ID."""
    return db.query(JobListing).filter(JobListing.id == job_id).first()


def save_user_job(db: Session, user_id: str, job_id: str, notes: str = "") -> SavedJob:
    """Save/bookmark a job for a user."""
    existing = (
        db.query(SavedJob)
        .filter(SavedJob.user_id == user_id, SavedJob.job_id == job_id)
        .first()
    )
    if existing:
        return existing

    saved = SavedJob(user_id=user_id, job_id=job_id, notes=notes)
    db.add(saved)
    db.commit()
    db.refresh(saved)
    return saved


def unsave_user_job(db: Session, user_id: str, job_id: str) -> bool:
    """Remove a saved job for a user."""
    saved = (
        db.query(SavedJob)
        .filter(SavedJob.user_id == user_id, SavedJob.job_id == job_id)
        .first()
    )
    if saved:
        db.delete(saved)
        db.commit()
        return True
    return False


def get_user_saved_jobs(db: Session, user_id: str) -> List[JobListing]:
    """Retrieve all jobs saved by a specific user."""
    saved_records = (
        db.query(SavedJob)
        .filter(SavedJob.user_id == user_id)
        .order_by(desc(SavedJob.saved_at))
        .all()
    )
    job_ids = [s.job_id for s in saved_records]
    if not job_ids:
        return []
    return db.query(JobListing).filter(JobListing.id.in_(job_ids)).all()


def get_market_overview_stats(db: Session) -> Dict[str, Any]:
    """Summarize currently collected employer listings and catalog coverage."""
    from collections import Counter
    from backend.data_loader import load_role_catalog

    jobs = db.query(JobListing).filter(
        JobListing.is_active == 1,
        JobListing.source.like("Greenhouse-%"),
        JobListing.source != "Greenhouse-cloudflare",
    ).all()
    cutoff = utc_now().replace(tzinfo=None) - timedelta(days=7)
    work_modes = Counter(job.location_type or "unspecified" for job in jobs)
    experiences = Counter(job.experience_level or "Unspecified" for job in jobs)
    companies = Counter(job.company for job in jobs)
    locations = Counter(job.location or "Unspecified" for job in jobs)
    skills = Counter(skill for job in jobs for skill in set(job.get_required_skills()))
    role_counts = Counter(role.get("source_type") for role in load_role_catalog())
    salary_rows = [job for job in jobs if job.salary_max is not None and job.currency]
    currency_set = {job.currency for job in salary_rows}
    comparable = len(currency_set) == 1
    minima = [job.salary_min for job in salary_rows if job.salary_min is not None]
    maxima = [job.salary_max for job in salary_rows]
    return {
        "total_active_listings": len(jobs),
        "new_this_week": sum(bool(job.posted_at and job.posted_at.replace(tzinfo=None) >= cutoff) for job in jobs),
        "top_demand_skills": [{"skill": skill, "demand_count": n} for skill, n in skills.most_common(15)],
        "top_hiring_roles": [{"company": name, "count": n} for name, n in companies.most_common(8)],
        "location_distribution": [{"location": name, "count": n} for name, n in locations.most_common(8)],
        "work_mode_distribution": dict(work_modes),
        "experience_distribution": dict(experiences),
        "salary_insights": {
            "average_salary_min": round(sum(minima) / len(minima), 2) if comparable and minima else None,
            "average_salary_max": round(sum(maxima) / len(maxima), 2) if comparable and maxima else None,
            "highest_salary": max(maxima) if comparable else None,
            "currency": next(iter(currency_set)) if comparable else None,
        },
        "emerging_roles_count": role_counts["emerging_cluster"],
        "forecasted_roles_count": role_counts["known_role"],
    }
