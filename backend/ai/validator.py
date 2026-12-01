"""
backend/ai/validator.py
=======================
Deterministic Python Validator to enforce zero-hallucination guardrails.
Verifies:
  1. Mentioned forecasts (bps / %) and match scores match actual ml_context.
  2. Mentioned IT roles exist in the 60-role catalog.
  3. Responses cite verified ML tools or catalog sources.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set

from backend.data_loader import build_role_index, load_role_catalog

logger = logging.getLogger(__name__)


@dataclass
class ValidationResult:
    passed: bool
    violations: List[str] = field(default_factory=list)
    verified_numbers: List[float] = field(default_factory=list)
    flagged_numbers: List[float] = field(default_factory=list)
    flagged_roles: List[str] = field(default_factory=list)


def _get_known_role_names() -> Set[str]:
    """Retrieve normalized set of all 60 role names from catalog."""
    catalog = load_role_catalog()
    names = set()
    for r in catalog:
        name = str(r.get("role_name", "")).strip().lower()
        if name:
            names.add(name)
            # Add common variations
            names.add(name.replace("/", " "))
            names.add(name.replace("-", " "))
    return names


_METRIC = re.compile(r"([+-]?\d+(?:\.\d+)?)\s*(%|bps\b)", re.I)
_ROLE_ID = re.compile(r"\b(?:ROLE|CLUSTER)_\d+\b", re.I)
_PERCENT_FIELDS = {
    "growth_pct", "growth_pct_6m", "growth_pct_12m", "skill_overlap_pct",
    "match_score", "job_matches", "personal_fit", "current_readiness", "future_potential", "final_score",
}


def _grounded_metrics(context):
    metrics = {"%": [], "bps": []}

    def collect(value, key=""):
        if isinstance(value, dict):
            for name, item in value.items():
                collect(item, name)
        elif isinstance(value, list):
            for item in value:
                collect(item, key)
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            if key.endswith("_bps"):
                metrics["bps"].append(value)
            elif key in _PERCENT_FIELDS:
                metrics["%"].append(value)

    collect(context)
    return metrics


def validate_ai_response(
    text: str,
    ml_context: Optional[Dict[str, Any]] = None,
    citations: Optional[List[str]] = None,
    tolerance: float = 0.01,
) -> ValidationResult:
    """
    Validate that:
      1. Every cited metric (% or bps) exists in ml_context within numerical tolerance.
      2. No non-catalog role names are fabricated.
      3. Citations or sources are referenced.
    """
    violations: List[str] = []
    flagged_numbers: List[float] = []
    verified_numbers: List[float] = []
    flagged_roles: List[str] = []

    context_dict = ml_context or {}
    metrics = _grounded_metrics(context_dict)

    for claim in _METRIC.finditer(text):
        written, unit = claim.groups()
        value = float(written)
        precision = len(written.partition(".")[2])
        max_error = max(tolerance, 0.5 * 10 ** -precision)
        if any(abs(value - known) <= max_error for known in metrics[unit.lower()]):
            verified_numbers.append(value)
        else:
            flagged_numbers.append(value)
            violations.append(f"Ungrounded metric: {written} {unit} is absent from metric fields in the supplied evidence.")

    catalog_ids = {role["role_id"].upper() for role in load_role_catalog() if role.get("role_id")}
    for identifier in sorted({match.upper() for match in _ROLE_ID.findall(text)} - catalog_ids):
        flagged_roles.append(identifier)
        violations.append(f"Unknown role identifier: {identifier}.")

    # 2. Role Name Verification
    known_roles = _get_known_role_names()
    context_roles: Set[str] = set()
    for key in ["job_titles", "allowed_roles", "role_name", "roles"]:
        val = context_dict.get(key)
        if isinstance(val, list):
            for v in val:
                context_roles.add(str(v).strip().lower())
        elif isinstance(val, str):
            context_roles.add(val.strip().lower())

    role_pattern = re.findall(
        r"\b([A-Z][a-zA-Z0-9\+\#\.\/]+(?:\s+[A-Z][a-zA-Z0-9\+\#\.\/]+)*\s+(?:Engineer|Architect|Specialist|Developer|Administrator|Lead|Scientist|Wizard|Ninja|Guru|Consultant|Manager))\b",
        text,
    )
    for candidate in role_pattern:
        cand_clean = candidate.strip().lower().replace("/", " ").replace("-", " ")
        # Check if candidate or substring matches any known role or contextual job title
        is_known = (
            any(cand_clean in k or k in cand_clean for k in known_roles)
            or any(cand_clean in cr or cr in cand_clean for cr in context_roles)
        )
        if not is_known:
            flagged_roles.append(candidate)
            violations.append(
                f"Unknown or hallucinated role name detected: '{candidate}' (not in 60-role catalog)."
            )

    # 3. Citation Check
    has_bracket_citation = bool(re.search(r"\[(Role Catalog|ML Tool|SHAP|Roadmap|Source)[^\]]*\]", text, re.IGNORECASE))
    has_explicit_citations = bool(citations and len(citations) > 0)
    if not has_bracket_citation and not has_explicit_citations:
        violations.append("Response lacks mandatory provenance citations (e.g., [Role Catalog: <role_id>]).")

    passed = len(violations) == 0
    return ValidationResult(
        passed=passed,
        violations=violations,
        verified_numbers=verified_numbers,
        flagged_numbers=flagged_numbers,
        flagged_roles=flagged_roles,
    )
