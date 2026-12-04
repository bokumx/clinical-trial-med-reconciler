"""
Cross-language terminology standardization, formal PO != NG route grouping,
and Taiwan OTC / fixed-dose combination guardrails (zero third-party dependencies).
"""

from __future__ import annotations

import json
import os
import re

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_SHARED_TERMINOLOGY_DIR = os.path.join(_REPO_ROOT, "shared", "terminology")
_DRUG_CATALOG_PATH = os.path.join(_SHARED_TERMINOLOGY_DIR, "drug_catalog.v1.json")
_LEXICON_CT_PATH = os.path.join(_SHARED_TERMINOLOGY_DIR, "lexicon_and_ct.v1.json")


def _load_json(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


_DRUG_CATALOG_DOC: dict = _load_json(_DRUG_CATALOG_PATH)
LEXICON_AND_CT: dict = _load_json(_LEXICON_CT_PATH)
DRUG_CATALOG: list[dict] = list(_DRUG_CATALOG_DOC["entries"])

_ROUTE_CFG = LEXICON_AND_CT["route"]
_FREQ_CFG = LEXICON_AND_CT["frequency"]
_DOSE_CFG = LEXICON_AND_CT["dose_unit"]
_GUARDRAILS = LEXICON_AND_CT["combo_and_otc_guardrails"]
_CARE_CFG = LEXICON_AND_CT["care_settings"]

FREQ_TO_DAILY: dict[str, float] = dict(_FREQ_CFG["freq_to_daily"])
CANON_FREQ_GROUP: dict[str, str] = dict(_FREQ_CFG["canon_freq_group"])
FREQ_CODE_COLLAPSE: dict[str, str] = dict(_FREQ_CFG["code_collapse_map"])
DOSAGE_FORM_UNIT_MAP: dict[str, str] = dict(_DOSE_CFG["dosage_form_unit_map"])

INPATIENT_SETTINGS: set[str] = set(_CARE_CFG["inpatient_settings"])
SETTING_PRIORITY: dict[str, int] = dict(_CARE_CFG["setting_priority"])

OPHTHALMIC_ROUTES: set[str] = set(_ROUTE_CFG["ophthalmic_routes"])
TOPICAL_ROUTES: set[str] = set(_ROUTE_CFG["topical_routes"])
SYSTEMIC_ROUTES: set[str] = set(_ROUTE_CFG["systemic_routes"])

_ROUTE_ALIAS_TO_GROUP: dict[str, str] = {}
for _group, _aliases in _ROUTE_CFG["route_groups"].items():
    for _alias in _aliases:
        _ROUTE_ALIAS_TO_GROUP[_alias.strip().upper()] = _group


def normalize_route_group(route: str) -> str:
    """
    Normalize administration route into a canonical comparison group.
    Formally separates PO (oral) from NG (nasogastric/enteral tube) per lexicon_and_ct.v1.json.
    """
    r = (route or "").strip().upper()
    if not r:
        return ""
    return _ROUTE_ALIAS_TO_GROUP.get(r, r)


def _compile_alias_entries(entries: list[dict]) -> list[tuple[str, re.Pattern | None, dict]]:
    pairs: list[tuple[str, dict]] = []
    for entry in entries:
        for alias in entry["aliases"]:
            pairs.append((alias.lower(), entry))
    pairs.sort(key=lambda x: len(x[0]), reverse=True)
    compiled: list[tuple[str, re.Pattern | None, dict]] = []
    for alias, entry in pairs:
        if alias.isascii():
            if alias == "asa":
                pat = re.compile(r"(?<![a-z0-9\-])asa(?![a-z0-9])", re.IGNORECASE)
            else:
                pat = re.compile(rf"(?<![a-z0-9]){re.escape(alias)}(?![a-z0-9])", re.IGNORECASE)
            compiled.append((alias, pat, entry))
        else:
            compiled.append((alias, None, entry))
    return compiled


_COMBO_ALIASES = _compile_alias_entries(
    [e for e in DRUG_CATALOG if not e.get("is_non_conmed") and " / " in e["cmdecod"]]
)
_ACTIVE_SINGLE_ALIASES = _compile_alias_entries(
    [e for e in DRUG_CATALOG if not e.get("is_non_conmed") and " / " not in e["cmdecod"]]
)
_NON_CONMED_ALIASES = _compile_alias_entries([e for e in DRUG_CATALOG if e.get("is_non_conmed")])

_NON_DRUG_SLASH_TOKENS = set(_GUARDRAILS["non_drug_slash_tokens"])
_NON_DRUG_HYPHEN_TOKENS = _NON_DRUG_SLASH_TOKENS | set(_GUARDRAILS["non_drug_hyphen_extra_tokens"])
_UNMAPPED_COMBO_BRANDS = tuple(
    _GUARDRAILS["unmapped_combo_brands"] + _GUARDRAILS["taiwan_otc_combo_guardrails"]
)

_ADMIXTURE_VEHICLE_RE = re.compile(_GUARDRAILS["admixture_vehicle_pattern"], re.IGNORECASE)
_STANDALONE_DILUENT_RE = re.compile(_GUARDRAILS["standalone_diluent_pattern"], re.IGNORECASE)
_LARGE_VOLUME_FLUID_RE = re.compile(_GUARDRAILS["large_volume_fluid_pattern"], re.IGNORECASE)
_OPHTHALMIC_OTIC_RE = re.compile(_GUARDRAILS["ophthalmic_otic_pattern"], re.IGNORECASE)
_TOPICAL_FORM_RE = re.compile(_GUARDRAILS["topical_form_pattern"], re.IGNORECASE)


def is_unmapped_combination_drug(lower_name: str) -> bool:
    """Detect unmapped fixed-dose & Taiwan OTC combo strings while never blocking solo HCTZ."""
    for brand in _UNMAPPED_COMBO_BRANDS:
        if brand.isascii():
            if re.search(rf"(?<![a-z0-9]){re.escape(brand)}(?![a-z0-9])", lower_name):
                return True
        elif brand in lower_name:
            return True
    if re.search(r"(?<![a-z])co-[a-z]{3,}", lower_name):
        return True

    if re.search(r"\b(?:hct|hctz|hydrochlorothiazide)\b", lower_name):
        other_tokens = [
            tok
            for tok in re.findall(r"[a-z]{3,}", lower_name)
            if tok not in _NON_DRUG_HYPHEN_TOKENS
            and tok not in ("hct", "hctz", "hydrochlorothiazide", "dichlotride")
        ]
        if other_tokens:
            return True

    cleaned = _ADMIXTURE_VEHICLE_RE.sub("", lower_name)
    cleaned_no_dose = re.sub(
        r"\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b",
        " ",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned_no_dose = re.sub(r"\s+", " ", cleaned_no_dose)

    for m in re.finditer(r"([a-z]{3,})\s*(?:/|\+)\s*([a-z]{3,})", cleaned_no_dose):
        if m.group(1) not in _NON_DRUG_SLASH_TOKENS and m.group(2) not in _NON_DRUG_SLASH_TOKENS:
            return True

    for m in re.finditer(r"(?<![a-z])([a-z]{4,})-([a-z]{4,})(?![a-z])", cleaned):
        if m.group(1) not in _NON_DRUG_HYPHEN_TOKENS and m.group(2) not in _NON_DRUG_HYPHEN_TOKENS:
            return True

    return False


def _match_tier(
    lower_name: str, tier: list[tuple[str, re.Pattern | None, dict]]
) -> tuple[str, dict] | None:
    for alias, pat, entry in tier:
        matched = bool(pat.search(lower_name)) if pat is not None else (alias in lower_name)
        if matched:
            return alias, entry
    return None


def standardize_drug(raw_name: str, route: str = "") -> dict:
    """
    Map raw order name (CMTRT) to standardized generic name (CMDECOD), RxNorm RxCUI,
    and WHO ATC code with 3-phase safety precedence.
    """
    raw_clean = (raw_name or "").strip()
    lower_name = raw_clean.lower()
    route_upper = (route or "").strip().upper()

    def _build_hit(alias: str, entry: dict) -> dict:
        atc_code = entry["atc_code"]
        atc_class = entry["atc_class"]
        atc_class_zh = entry["atc_class_zh"]
        overrides = entry.get("route_atc_overrides", {})

        if "ophthalmic_otic" in overrides:
            is_ophth_route = route_upper in OPHTHALMIC_ROUTES
            is_ophth_name = (
                bool(_OPHTHALMIC_OTIC_RE.search(lower_name))
                and ("oral" not in lower_name)
                and (route_upper not in SYSTEMIC_ROUTES)
            )
            if is_ophth_route or is_ophth_name:
                ov = overrides["ophthalmic_otic"]
                atc_code = ov["atc_code"]
                atc_class = ov["atc_class"]
                atc_class_zh = ov["atc_class_zh"]

        if "topical" in overrides:
            is_top_route = route_upper in TOPICAL_ROUTES
            is_top_name = bool(_TOPICAL_FORM_RE.search(lower_name)) and (route_upper not in SYSTEMIC_ROUTES)
            if is_top_route or is_top_name:
                ov = overrides["topical"]
                atc_code = ov["atc_code"]
                atc_class = ov["atc_class"]
                atc_class_zh = ov["atc_class_zh"]

        return {
            "cmtrt": raw_clean,
            "cmdecod": entry["cmdecod"],
            "atc_code": atc_code,
            "rxcui": entry.get("rxcui"),
            "atc_class": atc_class,
            "atc_class_zh": atc_class_zh,
            "matched_alias": alias,
            "default_indication": entry.get("default_indication", "Unspecified — Review Chart"),
            "mapping_confidence": 0.99 if alias == entry["cmdecod"].lower() else 0.96,
            "is_mapped": True,
            "is_non_conmed": bool(entry.get("is_non_conmed", False)),
        }

    combo_hit = _match_tier(lower_name, _COMBO_ALIASES)
    if not combo_hit and ("/" in lower_name or "+" in lower_name):
        stripped_for_combo = re.sub(
            r"\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b",
            " ",
            lower_name,
            flags=re.IGNORECASE,
        )
        stripped_for_combo = re.sub(r"\s+", " ", stripped_for_combo)
        combo_hit = _match_tier(stripped_for_combo, _COMBO_ALIASES)
    if combo_hit:
        return _build_hit(*combo_hit)

    is_unmapped_combo = is_unmapped_combination_drug(lower_name)

    if not is_unmapped_combo:
        active_hit = _match_tier(lower_name, _ACTIVE_SINGLE_ALIASES)
        if active_hit:
            return _build_hit(*active_hit)

    non_cm_hit = _match_tier(lower_name, _NON_CONMED_ALIASES)
    if non_cm_hit:
        alias, entry = non_cm_hit
        if entry["atc_code"] == "STUDY-IP":
            return _build_hit(alias, entry)
        if (
            not _ADMIXTURE_VEHICLE_RE.search(lower_name)
            and _STANDALONE_DILUENT_RE.match(lower_name)
            and not _LARGE_VOLUME_FLUID_RE.search(lower_name)
        ):
            return _build_hit(alias, entry)

    stripped = re.sub(
        r"(?<![a-z0-9])(?:\d+(?:\.\d+)?|\.\d+)(?:/(?:\d+(?:\.\d+)?|\.\d+))?\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)(?![a-z0-9])",
        "",
        raw_clean,
        flags=re.IGNORECASE,
    )
    stripped = re.sub(
        r"(?<![a-z0-9])(?:tab|tabs|tablet|tablets|cap|caps|capsule|capsules|amp|ampoule|vial|inj|injection|"
        r"syrup|susp|suspension|soln|solution|oral|ivpb|iv|po|f\.c\.|f\.c|fc|s\.r\.|s\.r|sr|x\.r\.|x\.r|xr|e\.r\.|e\.r|er)(?![a-z0-9])",
        "",
        stripped,
        flags=re.IGNORECASE,
    )
    stripped = re.sub(r"\(\s*\)", "", stripped)
    stripped = re.sub(r"\s+", " ", stripped)
    stripped = re.sub(r"^[ .\-/()]+|[ .\-/()]+$", "", stripped)
    fallback_decod = (stripped or raw_clean).upper()

    return {
        "cmtrt": raw_clean,
        "cmdecod": fallback_decod,
        "atc_code": "UNMAPPED",
        "rxcui": None,
        "atc_class": (
            "Unmapped Combination Product (Manual WHO Drug Coding Required)"
            if is_unmapped_combo
            else "Unmapped Formulary Item (Requires Manual WHO Drug Coding)"
        ),
        "atc_class_zh": (
            "未收錄複方藥品（需人工拆分／WHO Drug 編碼）"
            if is_unmapped_combo
            else "未收錄院內品項（需人工 WHO Drug 編碼）"
        ),
        "matched_alias": None,
        "default_indication": "Unspecified — Review Chart",
        "mapping_confidence": 0.50,
        "is_mapped": False,
        "is_non_conmed": False,
    }
