"""
Zero-dependency clinical parsers synchronized 1:1 with web/src/domain/parsers/:
  - parse_iso_date / parse_partial_or_full_date (ISO-8601, Excel slash, Taiwan ROC 115/03/01, partial dates)
  - parse_dose (5-field dict: value, unit, orig_value, orig_unit, is_range_or_combo)
  - parse_frequency (bilingual standing phrases, QnH, PRN/STAT guards)
  - scrub_negated_clauses (NegEx v2 compiled directly from shared/terminology/lexicon_and_ct.v1.json)
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta

from .terminology import DOSAGE_FORM_UNIT_MAP, FREQ_CODE_COLLAPSE, FREQ_TO_DAILY, LEXICON_AND_CT

_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$")
_ROC_DATE_RE = re.compile(r"^(\d{2,3})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$")
_FLEX_DATE_RE = re.compile(r"^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$")
_YM_DATE_RE = re.compile(r"^(\d{4})[\/\-](\d{1,2})(?:-UNK)?$")
_YR_DATE_RE = re.compile(r"^(\d{4})(?:-UNK(?:-UNK)?)?$")


def parse_iso_date(date_str: str) -> datetime | None:
    """Strict calendar validation (years 1900..2100; rejects invalid dates and trailing garbage)."""
    if not date_str or not isinstance(date_str, str):
        return None
    s = date_str.strip().upper()
    m = _ISO_DATE_RE.match(s)
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if y < 1900 or y > 2100:
        return None
    try:
        return datetime(y, mo, d)
    except ValueError:
        return None


def format_iso_date(dt: datetime | None) -> str:
    if dt is None:
        return ""
    return dt.strftime("%Y-%m-%d")


def add_days(dt: datetime, days: int) -> datetime:
    return dt + timedelta(days=days)


def diff_days(end_dt: datetime, start_dt: datetime) -> int:
    return (end_dt - start_dt).days


def parse_partial_or_full_date(raw_str: str) -> dict:
    """
    Parse full or ISO-8601 partial dates ('2020', '2020-04', '2020-UNK-UNK', '2020-04-UNK'),
    plus Excel slash dates ('2026/3/1') and Taiwan ROC dates ('115/03/01' -> '2026-03-01').
    """
    s = (str(raw_str) if raw_str is not None else "").strip().upper()
    m_roc = _ROC_DATE_RE.match(s)
    if m_roc:
        roc_y = int(m_roc.group(1))
        if 50 <= roc_y <= 200:
            s = f"{roc_y + 1911}-{int(m_roc.group(2)):02d}-{int(m_roc.group(3)):02d}"
    else:
        m_flex = _FLEX_DATE_RE.match(s)
        if m_flex:
            s = f"{m_flex.group(1)}-{int(m_flex.group(2)):02d}-{int(m_flex.group(3)):02d}"

    full = parse_iso_date(s)
    if full is not None:
        iso = format_iso_date(full)
        return {
            "anchor_dt": full,
            "sort_date": iso,
            "iso_display": iso,
            "is_partial": False,
            "valid": True,
        }

    m_ym = _YM_DATE_RE.match(s)
    if m_ym:
        y, mo = int(m_ym.group(1)), int(m_ym.group(2))
        if 1900 <= y <= 2100 and 1 <= mo <= 12:
            dt = datetime(y, mo, 1)
            return {
                "anchor_dt": dt,
                "sort_date": format_iso_date(dt),
                "iso_display": f"{y:04d}-{mo:02d}",
                "is_partial": True,
                "valid": True,
            }

    m_yr = _YR_DATE_RE.match(s)
    if m_yr:
        y = int(m_yr.group(1))
        if 1900 <= y <= 2100:
            dt = datetime(y, 1, 1)
            return {
                "anchor_dt": dt,
                "sort_date": format_iso_date(dt),
                "iso_display": f"{y:04d}",
                "is_partial": True,
                "valid": True,
            }

    return {
        "anchor_dt": None,
        "sort_date": "",
        "iso_display": "",
        "is_partial": False,
        "valid": False,
    }


def parse_dose(dose_str: str) -> dict:
    """
    Five-field clinical dose parser matching web/src/domain/parsers/doseParser.ts 1:1.
    Returns: {value, unit, orig_value, orig_unit, is_range_or_combo}.
    """
    if not dose_str:
        return {
            "value": None,
            "unit": "",
            "orig_value": None,
            "orig_unit": "",
            "is_range_or_combo": False,
        }
    cleaned = str(dose_str).strip().replace(",", "")
    if not cleaned:
        return {
            "value": None,
            "unit": "",
            "orig_value": None,
            "orig_unit": "",
            "is_range_or_combo": False,
        }

    # 1. Dosage-form fraction FIRST (no trailing \b after CJK/# so Python & JS match identically)
    m_frac = re.match(
        r"^\s*(\d+)\s*/\s*(\d+)\s*(tablets?|tabs?|capsules?|caps?|pills?|pcs?|vials?|amps?|#|顆|粒|錠)(?![a-zA-Z])",
        cleaned,
        re.IGNORECASE,
    )
    if m_frac and float(m_frac.group(2)) > 0:
        v = round(float(m_frac.group(1)) / float(m_frac.group(2)), 6)
        raw_u = m_frac.group(3).lower()
        u = DOSAGE_FORM_UNIT_MAP.get(raw_u, raw_u)
        return {
            "value": v,
            "unit": u,
            "orig_value": v,
            "orig_unit": u,
            "is_range_or_combo": False,
        }

    # 2. Concentration with explicit numeric denominator ('1 g/100 mL', '250 mg/5 mL')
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
        orig_v = val
        orig_u = f"{num_u}/{den_v}{den_u}"
        if num_u in ("g", "gm"):
            val, num_u = round(val * 1000.0, 6), "mg"
        elif num_u in ("mcg", "ug", "µg", "μg"):
            val, num_u = round(val / 1000.0, 6), "mg"
        return {
            "value": val,
            "unit": f"{num_u}/{den_v}{den_u}",
            "orig_value": orig_v,
            "orig_unit": orig_u,
            "is_range_or_combo": False,
        }

    val: float | None = None
    unit = ""
    is_range_or_combo = False

    # 3. Range dose ('5-10 mg', '5–10 mg', '5～10 mg', '5 mg - 10 mg', '5 to 10 mg')
    m_range = re.search(
        r"((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?(?:[-~–—～]|\bto\b)\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:/[a-zA-Z]+)?)?",
        cleaned,
        re.IGNORECASE,
    )
    if m_range:
        val = float(m_range.group(2))
        unit = (m_range.group(3) or "").lower()
        is_range_or_combo = True
    else:
        # 4. Combo dose ('500/125 mg', '875 mg/125 mg')
        m_combo = re.search(
            r"((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+)",
            cleaned,
        )
        if m_combo:
            val = float(m_combo.group(1))
            unit = m_combo.group(3).lower()
            is_range_or_combo = True
        else:
            m = re.search(r"((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:/[a-zA-Z]+)?)?", cleaned)
            if not m:
                low = cleaned.lower()
                return {
                    "value": None,
                    "unit": low,
                    "orig_value": None,
                    "orig_unit": low,
                    "is_range_or_combo": False,
                }
            val = float(m.group(1))
            unit = (m.group(2) or "").lower()
            if unit == "to":
                unit = ""

    orig_value = val
    orig_unit = unit
    if unit in ("g", "gm", "gram", "grams"):
        return {
            "value": round(val * 1000.0, 6),
            "unit": "mg",
            "orig_value": orig_value,
            "orig_unit": "g",
            "is_range_or_combo": is_range_or_combo,
        }
    if unit in ("mcg", "ug", "µg", "μg"):
        return {
            "value": round(val / 1000.0, 6),
            "unit": "mg",
            "orig_value": orig_value,
            "orig_unit": "ug",
            "is_range_or_combo": is_range_or_combo,
        }
    return {
        "value": val,
        "unit": unit,
        "orig_value": orig_value,
        "orig_unit": orig_unit,
        "is_range_or_combo": is_range_or_combo,
    }


def parse_frequency(freq_str: str) -> dict:
    """Parse frequency string, extracting PRN/STAT flags and daily multiplier."""
    raw = (freq_str or "").strip().upper()
    is_prn = ("PRN" in raw) or ("必要" in raw) or ("AS NEEDED" in raw)

    base_code = "UNKNOWN"
    daily_mult: float | None = None
    is_chronic_phrase = False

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
                    base_code = FREQ_CODE_COLLAPSE.get(code, code)
                    daily_mult = mult
                    break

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


# Compile bilingual NegEx v2 directly from shared/terminology/lexicon_and_ct.v1.json
_NEGEX_CFG = LEXICON_AND_CT["negex_v2"]
_PSEUDO_RULES = [
    (re.compile(item["pattern"], re.IGNORECASE), item["token"], item["restore"])
    for item in _NEGEX_CFG["pseudo_negations"]
]
_POSTFIX_PREFIX_RES = [re.compile(pat, re.IGNORECASE) for pat in _NEGEX_CFG["postfix_prefix_patterns"]]

_EN_TRIGGER_ALT = "|".join(rf"\b{re.escape(t)}\b" for t in _NEGEX_CFG["en_triggers"])
_EN_TERM_ALT = "|".join(
    f"{t}\\b" if re.fullmatch(r"[a-z]+", t, re.IGNORECASE) else t
    for t in _NEGEX_CFG["en_terminators"]
)
_EN_NEGEX_RE = re.compile(
    rf"(?:{_EN_TRIGGER_ALT})(?:(?:\s+|,\s*)(?!{_EN_TERM_ALT})[^.;\n，。；、\s]+){{1,{_NEGEX_CFG['en_max_scope_tokens']}}}",
    re.IGNORECASE,
)

_ZH_TRIGGER_ALT = "|".join(re.escape(t) for t in _NEGEX_CFG["zh_triggers"])
_ZH_TERM_ALT = "|".join(_NEGEX_CFG["zh_terminators"])
_ZH_NEGEX_RE = re.compile(
    rf"(?:{_ZH_TRIGGER_ALT})(?:{re.escape(_NEGEX_CFG['zh_optional_modifier'])})?(?:(?!{_ZH_TERM_ALT}).){{1,{_NEGEX_CFG['zh_max_scope_chars']}}}",
    re.IGNORECASE,
)


def scrub_negated_clauses(text: str) -> str:
    """NegEx v2 bilingual negation scrubber compiled 1:1 from shared/ SSOT."""
    out = text or ""
    for pat, tok, _ in _PSEUDO_RULES:
        out = pat.sub(f" {tok} ", out)
    for pat in _POSTFIX_PREFIX_RES:
        out = pat.sub(" ", out)
    out = _EN_NEGEX_RE.sub(" ", out)
    out = _ZH_NEGEX_RE.sub(" ", out)
    for _, tok, restore in _PSEUDO_RULES:
        out = out.replace(tok, restore)
    return re.sub(r"\s+", " ", out).strip()
