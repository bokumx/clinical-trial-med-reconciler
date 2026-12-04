"""
Taiwan Hospital Formulary to WHO ATC / RxNorm / CDISC SDTM CMDECOD Standardization Dictionary.

Loads canonical terminology and guardrails directly from the cross-language Single Source of Truth:
  - shared/terminology/drug_catalog.v1.json (77 active ConMed families w/ RxCUI & TC aliases + 2 exclusions)
  - shared/terminology/lexicon_and_ct.v1.json (CDISC CT, Taiwan OTC & combo guardrails, route/frequency maps)

Preserves original hospital order names (CMTRT) for GCP ALCOA+ / Source Data Verification (SDV),
while mapping brand names, Chinese names, and hospital abbreviations to standardized generic
ingredient names (CMDECOD), RxNorm RxCUI, and WHO ATC 5th-level codes (CMCLASCD / CMCLAS).
"""

from __future__ import annotations

import json
import os
import re

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_SHARED_TERMINOLOGY_DIR = os.path.join(_REPO_ROOT, "shared", "terminology")
_DRUG_CATALOG_PATH = os.path.join(_SHARED_TERMINOLOGY_DIR, "drug_catalog.v1.json")
_LEXICON_CT_PATH = os.path.join(_SHARED_TERMINOLOGY_DIR, "lexicon_and_ct.v1.json")


def _load_shared_json(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


_DRUG_CATALOG_DOC: dict = _load_shared_json(_DRUG_CATALOG_PATH)
LEXICON_AND_CT: dict = _load_shared_json(_LEXICON_CT_PATH)
DRUG_CATALOG: list[dict] = list(_DRUG_CATALOG_DOC["entries"])


# Partition alias lists into 3 strict precedence tiers so IV admixtures (e.g., 'Vancomycin in 0.9% Sodium Chloride')
# NEVER get swallowed by flush/diluent exclusions and combo products match before single ingredients.
def _compile_alias_entries(entries: list[dict]) -> list[tuple[str, re.Pattern | None, dict]]:
    pairs: list[tuple[str, dict]] = []
    for entry in entries:
        for alias in entry["aliases"]:
            pairs.append((alias.lower(), entry))
    pairs.sort(key=lambda x: len(x[0]), reverse=True)
    compiled: list[tuple[str, re.Pattern | None, dict]] = []
    for alias, entry in pairs:
        if alias.isascii():
            # Guard 'asa' so '5-ASA' / '4-ASA' (Mesalamine) NEVER miscodes as ASPIRIN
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
_NON_CONMED_ALIASES = _compile_alias_entries(
    [e for e in DRUG_CATALOG if e.get("is_non_conmed")]
)

_GUARDRAILS = LEXICON_AND_CT["combo_and_otc_guardrails"]
_ROUTE_CFG = LEXICON_AND_CT["route"]
_FREQ_CFG = LEXICON_AND_CT["frequency"]
_DOSE_CFG = LEXICON_AND_CT["dose_unit"]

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

_OPHTHALMIC_ROUTES = set(_ROUTE_CFG["ophthalmic_routes"])
_TOPICAL_ROUTES = set(_ROUTE_CFG["topical_routes"])
_SYSTEMIC_ROUTES = set(_ROUTE_CFG["systemic_routes"])

FREQ_TO_DAILY: dict[str, float] = dict(_FREQ_CFG["freq_to_daily"])
_FREQ_CODE_COLLAPSE: dict[str, str] = dict(_FREQ_CFG["code_collapse_map"])
_DOSAGE_FORM_UNIT_MAP: dict[str, str] = dict(_DOSE_CFG["dosage_form_unit_map"])


def _is_unmapped_combination_drug(lower_name: str) -> bool:
    """Detect unmapped fixed-dose & Taiwan OTC combo strings while NEVER blocking solo HCTZ!"""
    # 1. Explicit unmapped fixed-dose & Taiwan OTC multi-ingredient brands + 'Co-' prefix combos
    for brand in _UNMAPPED_COMBO_BRANDS:
        if brand.isascii():
            if re.search(rf"(?<![a-z0-9]){re.escape(brand)}(?![a-z0-9])", lower_name):
                return True
        elif brand in lower_name:
            return True
    if re.search(r"(?<![a-z])co-[a-z]{3,}", lower_name):
        return True

    # 2. HCT/HCTZ combo ONLY when co-occurring with another real drug word (NEVER block solo HCTZ!)
    if re.search(r"\b(?:hct|hctz|hydrochlorothiazide)\b", lower_name):
        other_tokens = [
            tok for tok in re.findall(r"[a-z]{3,}", lower_name)
            if tok not in _NON_DRUG_HYPHEN_TOKENS
            and tok not in ("hct", "hctz", "hydrochlorothiazide", "dichlotride")
        ]
        if other_tokens:
            return True

    # 3. Strip inline strengths (e.g., 'Oxycodone 5mg / Acetaminophen 325mg' -> 'oxycodone / acetaminophen')
    cleaned = _ADMIXTURE_VEHICLE_RE.sub("", lower_name)
    cleaned_no_dose = re.sub(
        r"\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b",
        " ",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned_no_dose = re.sub(r"\s+", " ", cleaned_no_dose)

    # Slash / plus combos between two active alphabetic drug tokens
    for m in re.finditer(r"([a-z]{3,})\s*(?:/|\+)\s*([a-z]{3,})", cleaned_no_dose):
        left, right = m.group(1), m.group(2)
        if left not in _NON_DRUG_SLASH_TOKENS and right not in _NON_DRUG_SLASH_TOKENS:
            return True

    # Hyphenated two-drug combos (e.g., 'Acetaminophen-Hydrocodone', 'Fluticasone-Salmeterol')
    for m in re.finditer(r"(?<![a-z])([a-z]{4,})-([a-z]{4,})(?![a-z])", cleaned):
        left, right = m.group(1), m.group(2)
        if left not in _NON_DRUG_HYPHEN_TOKENS and right not in _NON_DRUG_HYPHEN_TOKENS:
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
    Map raw Taiwan hospital drug order name (CMTRT) to standardized generic name (CMDECOD),
    RxNorm RxCUI, and WHO ATC code, while strictly preserving original raw_name as cmtrt.
    Three-phase safety precedence:
      1. Multi-ingredient combo catalog entries
      1.5. Unmapped fixed-dose & Taiwan OTC combo guard (never drop 2nd active ingredient, never block solo HCTZ!)
      2. Active single-ingredient catalog entries (route-aware ophthalmic/topical ATC refinement)
      3. Non-ConMed exclusions (STUDY-IP or standalone flush/diluent only — never delete IV admixtures or >=500mL fluids!)
    """
    raw_clean = (raw_name or "").strip()
    lower_name = raw_clean.lower()
    route_upper = (route or "").strip().upper()

    def _build_hit(alias: str, entry: dict) -> dict:
        atc_code = entry["atc_code"]
        atc_class = entry["atc_class"]
        atc_class_zh = entry["atc_class_zh"]
        overrides = entry.get("route_atc_overrides", {})

        # Route/formulation-aware ATC refinement for ophthalmic/otic steroids (guard against 'Oral Drops'!)
        if "ophthalmic_otic" in overrides:
            is_ophth_route = route_upper in _OPHTHALMIC_ROUTES
            is_ophth_name = (
                bool(_OPHTHALMIC_OTIC_RE.search(lower_name))
                and ("oral" not in lower_name)
                and (route_upper not in _SYSTEMIC_ROUTES)
            )
            if is_ophth_route or is_ophth_name:
                ov = overrides["ophthalmic_otic"]
                atc_code = ov["atc_code"]
                atc_class = ov["atc_class"]
                atc_class_zh = ov["atc_class_zh"]

        # Route/formulation-aware ATC refinement for topical antifungals (NEVER flag shampoo/cream as systemic CYP3A4i!)
        if "topical" in overrides:
            is_top_route = route_upper in _TOPICAL_ROUTES
            is_top_name = bool(_TOPICAL_FORM_RE.search(lower_name)) and (route_upper not in _SYSTEMIC_ROUTES)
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
            "mapping_confidence": 0.99 if alias == entry["cmdecod"].lower() else 0.96,
            "is_mapped": True,
            "is_non_conmed": bool(entry.get("is_non_conmed", False)),
        }

    # Phase 1: Dedicated multi-ingredient combo entries (raw AND strength-stripped form)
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

    # Phase 1.5: Unmapped fixed-dose & Taiwan OTC combo guard
    is_unmapped_combo = _is_unmapped_combination_drug(lower_name)

    # Phase 2: Active single-ingredient drugs (checked BEFORE flush/diluent so IV admixtures are never deleted)
    if not is_unmapped_combo:
        active_hit = _match_tier(lower_name, _ACTIVE_SINGLE_ALIASES)
        if active_hit:
            return _build_hit(*active_hit)

    # Phase 3: Non-ConMed exclusions (Study IP always; saline ONLY if standalone flush/small diluent)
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

    # Phase 4: Clean fallback normalization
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
        "mapping_confidence": 0.50,
        "is_mapped": False,
        "is_non_conmed": False,
    }


def parse_dose(dose_str: str) -> tuple[float | None, str]:
    """
    Parse numeric dose value and normalized unit from strings like:
    '500 mg', '1,000 mg', '.5 mg', '1/2 tab', '1/2 顆', '1/2 tablets', '50 µg', '5-10 mg',
    '5 to 10 mg', '5～10 mg', '500/125 mg', '875 mg/125 mg', '1 g/100 mL'.
    """
    if not dose_str:
        return None, ""
    cleaned = str(dose_str).strip().replace(",", "")

    # 1. Dosage-form fraction FIRST (no trailing \b after CJK/# so Python & JS match 100% identically!)
    m_frac = re.match(
        r"^\s*(\d+)\s*/\s*(\d+)\s*(tablets?|tabs?|capsules?|caps?|pills?|pcs?|vials?|amps?|#|顆|粒|錠)(?![a-zA-Z])",
        cleaned,
        re.IGNORECASE,
    )
    if m_frac and float(m_frac.group(2)) > 0:
        num, den = float(m_frac.group(1)), float(m_frac.group(2))
        raw_u = m_frac.group(3).lower()
        norm_u = _DOSAGE_FORM_UNIT_MAP.get(raw_u, raw_u)
        return round(num / den, 6), norm_u

    # 2. Concentration with explicit numeric denominator (e.g., '1 g/100 mL', '250 mg/5 mL')
    m_conc = re.search(
        r"((?:\d+(?:\.\d+)?|\.\d+))\s*(mg|mcg|ug|µg|μg|g|gm|iu|meq|mmol)\s*/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*(ml|l)\b",
        cleaned,
        re.IGNORECASE,
    )
    if m_conc:
        val = float(m_conc.group(1))
        num_u = m_conc.group(2).lower()
        den_v = m_conc.group(3)
        den_u = m_conc.group(4).lower()
        if num_u in ("g", "gm"):
            val, num_u = round(val * 1000.0, 6), "mg"
        elif num_u in ("mcg", "ug", "µg", "μg"):
            val, num_u = round(val / 1000.0, 6), "mg"
        return val, f"{num_u}/{den_v}{den_u}"

    # 3. Range dose (supports '5-10 mg', '5–10 mg', '5～10 mg', '5 mg - 10 mg', '5 to 10 mg')
    m_range = re.search(
        r"((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?(?:[-~–—～]|\bto\b)\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:/[a-zA-Z]+)?)?",
        cleaned,
        re.IGNORECASE,
    )
    if m_range:
        val = float(m_range.group(2))
        unit = (m_range.group(3) or "").lower()
    else:
        # 4. Combo dose (supports '500/125 mg' AND '875 mg/125 mg')
        m_combo = re.search(
            r"((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+)",
            cleaned,
        )
        if m_combo:
            val = float(m_combo.group(1))
            unit = m_combo.group(3).lower()
        else:
            m = re.search(r"((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:/[a-zA-Z]+)?)?", cleaned)
            if not m:
                return None, cleaned.lower()
            val = float(m.group(1))
            unit = (m.group(2) or "").lower()
            if unit == "to":
                unit = ""

    if unit in ("g", "gm", "gram", "grams"):
        return round(val * 1000.0, 6), "mg"
    if unit in ("mcg", "ug", "µg", "μg"):
        return round(val / 1000.0, 6), "mg"
    return val, unit


def parse_frequency(freq_str: str) -> dict:
    """
    Parse frequency string, extracting PRN/STAT flags and daily multiplier.
    Guards chronic 'ONCE DAILY'/'ONCE WEEKLY'/'1X/DAY'/'TWICE DAILY' and 'STAT THEN Q8H'
    from being misclassified as 1-day STAT!
    """
    raw = (freq_str or "").strip().upper()
    is_prn = ("PRN" in raw) or ("必要" in raw) or ("AS NEEDED" in raw)

    base_code = "UNKNOWN"
    daily_mult: float | None = None
    is_chronic_phrase = False

    # 1. Explicit multi-word / bilingual standing frequencies FIRST
    if re.search(r"\b(?:ONCE\s+(?:A\s+)?DAY|ONCE\s+DAILY|1X\s*/\s*D(?:AY)?|1X\s+DAILY)\b", raw) or "每日一次" in raw or "一天一次" in raw:
        base_code, daily_mult, is_chronic_phrase = "QD", 1.0, True
    elif re.search(r"\b(?:ONCE\s+(?:A\s+)?WEEK|ONCE\s+WEEKLY|1X\s*/\s*W(?:K|EEK)?|1X\s+WEEKLY)\b", raw) or "每週一次" in raw:
        base_code, daily_mult, is_chronic_phrase = "QW", round(1.0 / 7.0, 4), True
    elif re.search(r"\b(?:TWICE\s+(?:A\s+)?DAY|TWICE\s+DAILY|2X\s*/\s*D(?:AY)?|2X\s+DAILY)\b", raw) or "每日兩次" in raw or "每日二次" in raw or "一天兩次" in raw:
        base_code, daily_mult, is_chronic_phrase = "BID", 2.0, True
    elif re.search(r"\b(?:THREE\s+TIMES\s+(?:A\s+)?DAY|THREE\s+TIMES\s+DAILY|3X\s*/\s*D(?:AY)?|3X\s+DAILY)\b", raw) or "每日三次" in raw or "一天三次" in raw:
        base_code, daily_mult, is_chronic_phrase = "TID", 3.0, True
    elif re.search(r"\b(?:FOUR\s+TIMES\s+(?:A\s+)?DAY|FOUR\s+TIMES\s+DAILY|4X\s*/\s*D(?:AY)?|4X\s+DAILY)\b", raw) or "每日四次" in raw or "一天四次" in raw:
        base_code, daily_mult, is_chronic_phrase = "QID", 4.0, True
    elif "每週一三五" in raw or re.search(r"(?<![A-Z0-9])M-W-F(?![A-Z0-9])", raw):
        base_code, daily_mult, is_chronic_phrase = "TIW", round(3.0 / 7.0, 4), True
    elif "EVERY OTHER DAY" in raw:
        base_code, daily_mult, is_chronic_phrase = "QOD", 0.5, True
    else:
        # Check explicit Q\d+H FIRST so '1 DROP OD Q4H' maps to Q4H (6/d), not OD (1/d)!
        m_qh = re.search(r"(?<![A-Z0-9])Q(\d+)(?:-\d+)?H(?![A-Z0-9])", raw)
        if m_qh:
            hrs = max(int(m_qh.group(1)), 1)
            base_code = f"Q{hrs}H"
            daily_mult = round(24.0 / hrs, 4)
        else:
            for code, mult in FREQ_TO_DAILY.items():
                if code in ("STAT", "ST", "ONCE", "NOW"):
                    continue
                if re.search(rf"(?<![A-Z0-9]){re.escape(code)}(?![A-Z0-9])", raw):
                    base_code = _FREQ_CODE_COLLAPSE.get(code, code)
                    daily_mult = mult
                    break

    # 2. STAT detection ONLY when NOT a chronic standing phrase and NOT 'STAT THEN Q8H' / '1ST DOSE STAT'
    has_standing_schedule = (base_code != "UNKNOWN") and (
        is_chronic_phrase
        or bool(re.search(r"\b(?:THEN|FOLLOWED\s+BY|1ST\s+DOSE|FIRST\s+DOSE|LOADING)\b", raw))
        or bool(re.search(r"\bX1\s*DAY\b", raw))
    )
    is_stat = (not has_standing_schedule) and (
        bool(re.search(r"(?<![A-Z0-9])(STAT|ST|ONCE|NOW|X1|1X)(?![A-Z0-9])", raw))
        or ("單次" in raw)
        or ("立即" in raw)
    )

    if is_stat:
        base_code = "STAT"
        daily_mult = 1.0
    elif is_prn and base_code == "UNKNOWN":
        base_code = "PRN"
        daily_mult = None

    return {
        "raw": freq_str,
        "base_code": base_code,
        "daily_multiplier": daily_mult,
        "is_prn": is_prn,
        "is_stat": is_stat,
    }


def export_dictionary_json(output_path: str) -> None:
    """Export flat drug dictionary JSON from shared SSOT for legacy frontend compatibility."""
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(DRUG_CATALOG, f, ensure_ascii=False, indent=2)
        f.write("\n")


if __name__ == "__main__":
    out = os.path.join(_REPO_ROOT, "web", "src", "data", "drugDictionary.json")
    export_dictionary_json(out)
    print(f"Exported {len(DRUG_CATALOG)} standardized drug entries from shared/ SSOT to {out}")
