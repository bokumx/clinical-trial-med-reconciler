"""
CDISC SDTM IG v3.4 Controlled Terminology (CMROUTE, CMDOSU, CMDOSFRQ, CMINDC) helpers.
Loaded directly from shared/terminology/lexicon_and_ct.v1.json (SSOT).
"""

from __future__ import annotations

import re

from .terminology import LEXICON_AND_CT

_CDISC_ROUTE_CT: dict[str, str] = dict(LEXICON_AND_CT["route"]["cdisc_route_ct"])
_CDISC_UNIT_CT_MAP: dict[str, str] = dict(LEXICON_AND_CT["dose_unit"]["unit_ct_map"])
_CDISC_UNIT_CT_ALLOWED: set[str] = set(LEXICON_AND_CT["dose_unit"]["cdisc_unit_ct_allowed"])
_CDISC_FREQ_CT: dict[str, str] = dict(LEXICON_AND_CT["frequency"]["cdisc_freq_ct"])

_PLACEHOLDER_INDC_RE = re.compile(
    r"待補病歷適應症|Indication Not Documented|Unspecified — Review Chart|Negated / Unspecified",
    re.IGNORECASE,
)


def to_cdisc_route(route: str) -> str:
    """Map raw route to CDISC SDTM CMROUTE CT (PO -> ORAL, NG -> NASOGASTRIC)."""
    up = (route or "").strip().upper()
    if not up:
        return ""
    return _CDISC_ROUTE_CT.get(up, up)


def normalize_cdisc_unit(unit: str) -> str:
    """Strict CDISC CT C71620 (UNIT) whitelist for CMDOSE / CMDOSTXT mutual exclusivity."""
    low = (unit or "").strip().lower()
    if not low:
        return ""
    mapped = _CDISC_UNIT_CT_MAP.get(low, "")
    return mapped if mapped and mapped in _CDISC_UNIT_CT_ALLOWED else ""


def to_cdisc_freq_code(freq_code: str, is_prn: bool, is_stat: bool) -> str:
    """Map parsed frequency code to CDISC SDTM CMDOSFRQ CT."""
    if is_stat or freq_code == "STAT":
        return "ONCE"
    up = (freq_code or "").strip().upper()
    if up and up != "UNKNOWN":
        return _CDISC_FREQ_CT.get(up, up)
    return "PRN" if is_prn else ""


def sanitize_cmindc_for_export(indication: str) -> str:
    """Strip placeholder/workflow labels before writing CMINDC to SDTM exports."""
    s = (indication or "").strip()
    if _PLACEHOLDER_INDC_RE.search(s):
        return ""
    return re.sub(r"\s*\((?:MH|AE)\)\s*$", "", s, flags=re.IGNORECASE).strip()
