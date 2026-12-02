"""
Deterministic Clinical Temporal & Medication Reconciliation Engine (Symbolic Layer).

Detects and reconciles clinical trial Concomitant Medication (ConMed) anomalies:
  1. ER_TO_WARD_DUPLICATE: Care-transition duplicate order (e.g., ER -> Ward across same or different brands)
  2. EARLY_REFILL_LEFTOVER: Early refill / stockpiling overlap with exact leftover days & carry-over calculation
  3. DOSE_TITRATION: Regimen dose/frequency change during active supply (auto-splits EDC stop/start dates)
  4. PRN_STAT_CONTEXTUAL: Emergency STAT or as-needed PRN overlap (contextual exception, no chronic carry-over)
  5. DUPLICATE_ORDER: Same-setting duplicate prescription

Always preserves original hospital drug name (CMTRT) alongside WHO ATC standardized ingredient (CMDECOD).
"""

from collections import defaultdict
from datetime import datetime, timedelta
import math
import re
from typing import Dict, List, Optional

from drug_dictionary import parse_dose, parse_frequency, standardize_drug


SETTING_PRIORITY = {"ER": 0, "WARD": 1, "ICU": 2, "OPD": 3}
INPATIENT_SETTINGS = {"ER", "WARD", "ICU"}
_ISO_DATE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})(?:[T\s].*)?$")

_CANON_FREQ_GROUP = {
    "QD": "QD", "Q24H": "QD", "DAILY": "QD", "QDAY": "QD", "OD": "QD", "QAM": "QD", "QPM": "QD",
    "QHS": "QHS", "HS": "QHS",
    "BID": "BID", "Q12H": "BID",
    "TID": "TID", "Q8H": "TID",
    "QID": "QID", "Q6H": "QID",
    "QOD": "QOD", "Q48H": "QOD",
    "Q3D": "Q3D", "Q72H": "Q3D",
}


def _parse_date(date_str: str) -> Optional[datetime]:
    if not date_str or not isinstance(date_str, str):
        return None
    m = _ISO_DATE_RE.match(date_str.strip())
    if not m:
        return None
    try:
        return datetime.strptime(m.group(1), "%Y-%m-%d")
    except ValueError:
        return None


def _fmt_date(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d")


def _safe_days_supply(raw_val) -> int:
    if raw_val is None or raw_val == "":
        return 1
    try:
        f = float(raw_val)
        if not math.isfinite(f):
            return 1
        return max(int(round(f)), 1)
    except (TypeError, ValueError, OverflowError):
        return 1


def _normalize_route_group(route: str) -> str:
    r = (route or "").strip().upper()
    if not r:
        return ""
    if r in ("PO", "PO/NG", "NG", "ORAL", "BY MOUTH"):
        return "PO"
    if r in ("IV", "IV DRIP", "IVPB", "IV PUSH", "INTRAVENOUS"):
        return "IV"
    if r in ("SC", "SQ", "SUBQ", "SUBCUTANEOUS"):
        return "SC"
    if r in ("IM", "INTRAMUSCULAR"):
        return "IM"
    if r in ("INH", "IH", "NEB", "INHALATION"):
        return "INH"
    if r in ("TOP", "TP", "TOPICAL"):
        return "TOP"
    return r


def _normalize_order(raw_order: Dict, idx: int) -> Optional[Dict]:
    start_dt = _parse_date(str(raw_order.get("start_date", "")))
    if start_dt is None:
        return None

    route_str = str(raw_order.get("route") or "").strip().upper()
    std = standardize_drug(raw_order.get("drug_name_raw", ""), route=route_str)
    if raw_order.get("cmdecod_override"):
        std = dict(std)
        std["cmdecod"] = str(raw_order["cmdecod_override"]).strip().upper()
        std["is_mapped"] = True
    if raw_order.get("atc_code_override"):
        std = dict(std)
        std["atc_code"] = str(raw_order["atc_code_override"]).strip().upper()
    dose_val, dose_unit = parse_dose(raw_order.get("dose", ""))
    raw_freq_val = raw_order.get("frequency")
    freq_str = str(raw_freq_val if raw_freq_val is not None else "QD").strip()
    freq_info = parse_frequency(freq_str)

    if raw_order.get("end_date") and not raw_order.get("days_supply"):
        end_dt = _parse_date(str(raw_order["end_date"])) or start_dt
        days_supply = max((end_dt - start_dt).days + 1, 1)
    else:
        days_supply = _safe_days_supply(raw_order.get("days_supply"))
        end_dt = start_dt + timedelta(days=days_supply - 1)

    if freq_info["is_stat"]:
        days_supply = 1
        end_dt = start_dt

    daily_mult = freq_info["daily_multiplier"]
    daily_dose = (
        round(dose_val * daily_mult, 4)
        if (dose_val is not None and daily_mult is not None)
        else None
    )

    return {
        "order_id": str(raw_order.get("order_id") or f"ORD-{idx + 1:03d}"),
        "cmtrt": std["cmtrt"],
        "cmdecod": std["cmdecod"],
        "atc_code": std["atc_code"],
        "atc_class": std["atc_class"],
        "atc_class_zh": std["atc_class_zh"],
        "is_mapped": std["is_mapped"],
        "is_non_conmed": bool(std.get("is_non_conmed", False)),
        "dose_raw": str(raw_order.get("dose", "")).strip(),
        "dose_value": dose_val,
        "dose_unit": dose_unit,
        "daily_dose": daily_dose,
        "frequency_raw": freq_str,
        "freq_code": freq_info["base_code"],
        "is_prn": freq_info["is_prn"],
        "is_stat": freq_info["is_stat"],
        # Preserve empty route as "" (NEVER guess "PO" for an IV/SC order missing route!)
        "route": str(raw_order.get("route") or "").strip().upper(),
        "care_setting": str(raw_order.get("care_setting") or "OPD").strip().upper(),
        "prescriber_dept": str(raw_order.get("prescriber_dept") or "").strip(),
        "start_date": _fmt_date(start_dt),
        "end_date": _fmt_date(end_dt),
        "start_dt": start_dt,
        "end_dt": end_dt,
        "days_supply": days_supply,
    }


def _is_regimen_different(prev: Dict, curr: Dict) -> bool:
    """Detect whether route group, dose strength, or scheduled frequency changed between two regular orders."""
    r1 = _normalize_route_group(prev["route"])
    r2 = _normalize_route_group(curr["route"])
    if r1 and r2 and r1 != r2:
        return True
    same_unit = bool(prev["dose_unit"] and curr["dose_unit"] and prev["dose_unit"] == curr["dose_unit"])
    if prev["dose_value"] is not None and curr["dose_value"] is not None:
        if same_unit and abs(prev["dose_value"] - curr["dose_value"]) > 1e-6:
            return True
    f1 = _CANON_FREQ_GROUP.get(prev["freq_code"], prev["freq_code"])
    f2 = _CANON_FREQ_GROUP.get(curr["freq_code"], curr["freq_code"])
    if f1 != f2:
        if same_unit and prev["daily_dose"] is not None and curr["daily_dose"] is not None:
            if abs(prev["daily_dose"] - curr["daily_dose"]) > 1e-6:
                return True
        elif prev["freq_code"] != "UNKNOWN" and curr["freq_code"] != "UNKNOWN":
            return True
    return False


def _is_care_transition_or_transfer(prev: Dict, curr: Dict, day_gap: int) -> bool:
    """Detect inpatient transitions across ER / WARD / ICU or inter-ward transfers within <= 5 days."""
    if day_gap > 5:
        return False
    if prev["care_setting"] in INPATIENT_SETTINGS and curr["care_setting"] in INPATIENT_SETTINGS:
        if prev["care_setting"] != curr["care_setting"]:
            return True
        if (
            prev["care_setting"] == "WARD"
            and curr["care_setting"] == "WARD"
            and prev["prescriber_dept"]
            and curr["prescriber_dept"]
            and prev["prescriber_dept"].lower() != curr["prescriber_dept"].lower()
        ):
            return True
    return False


def reconcile_orders(
    raw_orders: List[Dict],
    trial_day1: Optional[str] = None,
    carryover_mode: str = "carryover",
    use_atc_standardization: bool = True,
    use_clinical_rules: bool = True,
    exclude_non_conmed: bool = True,
) -> Dict:
    """
    Run deterministic temporal reconciliation across all medication orders.

    Parameters
    ----------
    raw_orders : list of dict
        Hospital medication order records.
    trial_day1 : str, optional
        Clinical trial Day 1 / ICF baseline date (YYYY-MM-DD) for temporal AE/MH guidance.
    carryover_mode : str
        'carryover' (merge outpatient early refills extending end date by leftover supply) or 'split'.
    use_atc_standardization : bool
        If False, simulates Baseline 1 (raw string grouping without WHO ATC mapping).
    use_clinical_rules : bool
        If False, simulates Baseline 2 (flags all ATC overlaps generically without
        Dose Titration splitting, PRN/STAT exception, or bed-transfer differentiation).
    exclude_non_conmed : bool
        If True, excludes non-ConMed items (IV saline flushes, protocol study IP) matching TS engine.
    """
    all_normalized = [n for i, o in enumerate(raw_orders) if (n := _normalize_order(o, i)) is not None]
    if exclude_non_conmed:
        excluded_orders = [o for o in all_normalized if o["is_non_conmed"]]
        normalized = [o for o in all_normalized if not o["is_non_conmed"]]
    else:
        excluded_orders = []
        normalized = all_normalized

    groups = defaultdict(list)
    for ord_item in normalized:
        key = ord_item["cmdecod"] if use_atc_standardization else ord_item["cmtrt"].upper()
        groups[key].append(ord_item)

    anomalies: List[Dict] = []
    edc_records: List[Dict] = []
    anomaly_counter = 1

    for group_key, items in groups.items():
        # Sort chronologically, breaking ties by care setting progression ER -> WARD -> ICU -> OPD
        items.sort(
            key=lambda x: (
                x["start_dt"],
                SETTING_PRIORITY.get(x["care_setting"], 9),
                x["order_id"],
            )
        )

        # Track active reconciled EDC segments for this drug group
        active_segments: List[Dict] = []

        for curr in items:
            # Avoid PRN/STAT shadowing bug: for regular orders, prefer overlapping regular segment first
            overlapping_seg = None
            if not (curr["is_prn"] or curr["is_stat"]):
                for seg in reversed(active_segments):
                    if not (seg["is_prn"] or seg["is_stat"]) and seg["effective_end_dt"] >= curr["start_dt"]:
                        overlapping_seg = seg
                        break
            if overlapping_seg is None:
                for seg in reversed(active_segments):
                    if seg["effective_end_dt"] >= curr["start_dt"]:
                        overlapping_seg = seg
                        break

            if overlapping_seg is None:
                # Merge consecutive 0-day-gap on-time outpatient refills (same regimen, OPD -> OPD) into 1 continuous EDC row
                if use_clinical_rules and carryover_mode == "carryover" and not (curr["is_prn"] or curr["is_stat"]) and curr["care_setting"] == "OPD":
                    contiguous_seg = None
                    for seg in reversed(active_segments):
                        prev_ord = seg["source_orders"][-1]
                        if (
                            not (seg["is_prn"] or seg["is_stat"])
                            and prev_ord["care_setting"] == "OPD"
                            and seg["effective_end_dt"] + timedelta(days=1) == curr["start_dt"]
                            and not _is_regimen_different(prev_ord, curr)
                        ):
                            contiguous_seg = seg
                            break
                    if contiguous_seg is not None:
                        contiguous_seg["effective_end_dt"] = curr["end_dt"]
                        contiguous_seg["nominal_end_dt"] = max(contiguous_seg["nominal_end_dt"], curr["end_dt"])
                        contiguous_seg["total_days_supply"] += curr["days_supply"]
                        contiguous_seg["source_orders"].append(curr)
                        if curr["cmtrt"] not in contiguous_seg["cmtrt_list"]:
                            contiguous_seg["cmtrt_list"].append(curr["cmtrt"])
                        contiguous_seg["reconciliation_note"] = "Merged consecutive on-time outpatient refill (0-day gap)."
                        contiguous_seg["reconciliation_note_zh"] = "已合併準時連續門診續領（無重疊、0 天間隔）。"
                        continue

                active_segments.append(
                    {
                        "cmtrt_list": [curr["cmtrt"]],
                        "primary_order": curr,
                        "source_orders": [curr],
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "atc_class": curr["atc_class"],
                        "dose_raw": curr["dose_raw"],
                        "frequency_raw": curr["frequency_raw"],
                        "route": curr["route"],
                        "start_dt": curr["start_dt"],
                        "effective_end_dt": curr["end_dt"],
                        "nominal_end_dt": curr["end_dt"],
                        "total_days_supply": curr["days_supply"],
                        "leftover_days_accumulated": 0,
                        "is_prn": curr["is_prn"],
                        "is_stat": curr["is_stat"],
                        "reconciliation_note": "No temporal conflict detected.",
                        "reconciliation_note_zh": "無給藥時間重疊或矛盾。",
                        "anomaly_ids": [],
                    }
                )
                continue

            prev_order = overlapping_seg["source_orders"][-1]
            overlap_days = (overlapping_seg["effective_end_dt"] - curr["start_dt"]).days + 1
            if curr["start_dt"] == prev_order["start_dt"]:
                overlap_days = min(
                    (overlapping_seg["effective_end_dt"] - overlapping_seg["start_dt"]).days + 1,
                    curr["days_supply"],
                )
            else:
                overlap_days = min(overlap_days, curr["days_supply"]) if curr["end_dt"] < overlapping_seg["effective_end_dt"] else overlap_days

            day_gap = (curr["start_dt"] - prev_order["start_dt"]).days
            cross_brand = prev_order["cmtrt"].strip().lower() != curr["cmtrt"].strip().lower()

            # Baseline 1 / 2 mode (fair naive setting heuristic without Dose Titration or PRN/STAT rules)
            if not use_clinical_rules:
                aid = f"ANM-{anomaly_counter:03d}"
                anomaly_counter += 1
                naive_type = (
                    "ER_TO_WARD_DUPLICATE"
                    if prev_order["care_setting"] == "ER" and curr["care_setting"] == "WARD"
                    else "EARLY_REFILL_LEFTOVER"
                )
                naive_leftover = overlap_days if naive_type == "EARLY_REFILL_LEFTOVER" else 0
                anomalies.append(
                    {
                        "anomaly_id": aid,
                        "type": naive_type,
                        "severity": "high",
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "order_ids": [prev_order["order_id"], curr["order_id"]],
                        "cmtrt_pair": [prev_order["cmtrt"], curr["cmtrt"]],
                        "cross_brand_caught": cross_brand,
                        "overlap_days": overlap_days,
                        "leftover_days": naive_leftover,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": f"Naive overlap of {overlap_days} days detected ({naive_type}).",
                        "summary_zh": f"基本規則偵測到 {overlap_days} 天重疊（{naive_type}）。",
                        "recommended_action_en": "Review overlapping orders manually.",
                        "recommended_action_zh": "請人工檢視重疊醫囑。",
                    }
                )
                overlapping_seg["effective_end_dt"] = max(overlapping_seg["effective_end_dt"], curr["end_dt"])
                overlapping_seg["nominal_end_dt"] = max(overlapping_seg["nominal_end_dt"], curr["end_dt"])
                overlapping_seg["source_orders"].append(curr)
                if curr["cmtrt"] not in overlapping_seg["cmtrt_list"]:
                    overlapping_seg["cmtrt_list"].append(curr["cmtrt"])
                overlapping_seg["anomaly_ids"].append(aid)
                continue

            # ==================================================================
            # Full Clinical Reconciliation Rules (Hybrid Symbolic Layer)
            # ==================================================================
            is_titration = _is_regimen_different(prev_order, curr)
            is_transfer = _is_care_transition_or_transfer(prev_order, curr, day_gap)
            is_discharge_rx = (
                prev_order["care_setting"] in ("WARD", "ICU")
                and curr["care_setting"] == "OPD"
                and "discharge" in curr["prescriber_dept"].lower()
            )

            # Rule 1: PRN / STAT Contextual Exception
            if prev_order["is_stat"] or prev_order["is_prn"] or curr["is_stat"] or curr["is_prn"]:
                aid = f"ANM-{anomaly_counter:03d}"
                anomaly_counter += 1
                anomalies.append(
                    {
                        "anomaly_id": aid,
                        "type": "PRN_STAT_CONTEXTUAL",
                        "severity": "info",
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "order_ids": [prev_order["order_id"], curr["order_id"]],
                        "cmtrt_pair": [prev_order["cmtrt"], curr["cmtrt"]],
                        "cross_brand_caught": cross_brand,
                        "overlap_days": overlap_days,
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": (
                            f"Contextual overlap ({overlap_days}d) involving STAT/PRN rescue order "
                            f"({prev_order['care_setting']} {prev_order['frequency_raw']} vs. "
                            f"{curr['care_setting']} {curr['frequency_raw']}). Not chronic stockpiling."
                        ),
                        "summary_zh": (
                            f"偵測到 STAT 急用或 PRN 必要時用藥與常規處方重疊（{overlap_days} 天），"
                            f"屬於臨床急用／輔助給藥例外，不計入慢箋餘藥累加。"
                        ),
                        "recommended_action_en": "Log STAT/PRN rescue entry separately from standing regimen; verify eMAR administration.",
                        "recommended_action_zh": "建議將 STAT/PRN 單次或必要時給藥與常規處分開登錄 EDC，並確認實際給藥紀錄。",
                    }
                )
                active_segments.append(
                    {
                        "cmtrt_list": [curr["cmtrt"]],
                        "primary_order": curr,
                        "source_orders": [curr],
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "atc_class": curr["atc_class"],
                        "dose_raw": curr["dose_raw"],
                        "frequency_raw": curr["frequency_raw"],
                        "route": curr["route"],
                        "start_dt": curr["start_dt"],
                        "effective_end_dt": curr["end_dt"],
                        "nominal_end_dt": curr["end_dt"],
                        "total_days_supply": curr["days_supply"],
                        "leftover_days_accumulated": 0,
                        "is_prn": curr["is_prn"],
                        "is_stat": curr["is_stat"],
                        "reconciliation_note": "Kept separate as STAT/PRN contextual order.",
                        "reconciliation_note_zh": "依 STAT/PRN 例外規則獨立登錄，未累加餘藥。",
                        "anomaly_ids": [aid],
                    }
                )
                continue

            # Rule 1.5: Discharge Take-Home Transition Overlap
            if is_discharge_rx:
                aid = f"ANM-{anomaly_counter:03d}"
                anomaly_counter += 1
                trunc_end = max(curr["start_dt"] - timedelta(days=1), overlapping_seg["start_dt"])
                anomalies.append(
                    {
                        "anomaly_id": aid,
                        "type": "DISCHARGE_TRANSITION",
                        "severity": "medium",
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "order_ids": [prev_order["order_id"], curr["order_id"]],
                        "cmtrt_pair": [prev_order["cmtrt"], curr["cmtrt"]],
                        "cross_brand_caught": cross_brand,
                        "overlap_days": overlap_days,
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": f"Inpatient-to-discharge transition ({overlap_days}d nominal overlap on {curr['start_date']}).",
                        "summary_zh": f"出院帶藥銜接重疊（{overlap_days} 天）：住院端醫囑於出院日停止並銜接出院帶藥。",
                        "recommended_action_en": "Bridge inpatient and discharge Rx cleanly without carrying over inpatient UDD days.",
                        "recommended_action_zh": "依出院日銜接住院與出院帶藥，不累計住院剩餘天數。",
                    }
                )
                if is_titration:
                    overlapping_seg["effective_end_dt"] = trunc_end
                    overlapping_seg["nominal_end_dt"] = trunc_end
                    overlapping_seg["leftover_days_accumulated"] = 0
                    overlapping_seg["anomaly_ids"].append(aid)
                    active_segments.append(
                        {
                            "cmtrt_list": [curr["cmtrt"]],
                            "primary_order": curr,
                            "source_orders": [curr],
                            "cmdecod": curr["cmdecod"],
                            "atc_code": curr["atc_code"],
                            "atc_class": curr["atc_class"],
                            "dose_raw": curr["dose_raw"],
                            "frequency_raw": curr["frequency_raw"],
                            "route": curr["route"],
                            "start_dt": curr["start_dt"],
                            "effective_end_dt": curr["end_dt"],
                            "nominal_end_dt": curr["end_dt"],
                            "total_days_supply": curr["days_supply"],
                            "leftover_days_accumulated": 0,
                            "is_prn": False,
                            "is_stat": False,
                            "reconciliation_note": f"Discharge maintenance regimen through {curr['end_date']}.",
                            "reconciliation_note_zh": f"出院帶藥維持劑量至 {curr['end_date']}。",
                            "anomaly_ids": [aid],
                        }
                    )
                else:
                    overlapping_seg["effective_end_dt"] = max(overlapping_seg["effective_end_dt"], curr["end_dt"])
                    overlapping_seg["nominal_end_dt"] = max(overlapping_seg["nominal_end_dt"], curr["end_dt"])
                    # Update cumulative supply accurately from the discharge Rx onset
                    inpatient_consumed = max((curr["start_dt"] - overlapping_seg["start_dt"]).days, 0)
                    overlapping_seg["total_days_supply"] = inpatient_consumed + curr["days_supply"]
                    overlapping_seg["source_orders"].append(curr)
                    if curr["cmtrt"] not in overlapping_seg["cmtrt_list"]:
                        overlapping_seg["cmtrt_list"].append(curr["cmtrt"])
                    overlapping_seg["anomaly_ids"].append(aid)
                continue

            # Rule 2: Care Transition / Bed-Transfer Duplicate (ER <-> WARD <-> ICU or Inter-Ward)
            if is_transfer and not is_titration:
                aid = f"ANM-{anomaly_counter:03d}"
                anomaly_counter += 1
                anomalies.append(
                    {
                        "anomaly_id": aid,
                        "type": "ER_TO_WARD_DUPLICATE",
                        "severity": "high",
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "order_ids": [prev_order["order_id"], curr["order_id"]],
                        "cmtrt_pair": [prev_order["cmtrt"], curr["cmtrt"]],
                        "cross_brand_caught": cross_brand,
                        "overlap_days": overlap_days,
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": (
                            f"Care-transition duplicate ({overlap_days}d overlap): "
                            f"'{prev_order['cmtrt']}' ({prev_order['prescriber_dept'] or prev_order['care_setting']}) and "
                            f"'{curr['cmtrt']}' ({curr['prescriber_dept'] or curr['care_setting']}) map to {curr['cmdecod']} ({curr['atc_code']})."
                        ),
                        "summary_zh": (
                            f"轉床重複開藥（重疊 {overlap_days} 天）：前單位開立「{prev_order['cmtrt']}」，"
                            f"轉床後又開立「{curr['cmtrt']}」，經 WHO ATC 確認皆為同一成分 {curr['cmdecod']}（{curr['atc_code']}）。"
                        ),
                        "recommended_action_en": "Verify receiving unit eMAR, truncate prior overlap, and merge into one continuous EDC row.",
                        "recommended_action_zh": "建議核對轉入單位 eMAR 實際給藥紀錄，截斷前單位重疊天數並合併為單一連續 EDC 紀錄。",
                    }
                )
                overlapping_seg["effective_end_dt"] = max(overlapping_seg["effective_end_dt"], curr["end_dt"])
                overlapping_seg["nominal_end_dt"] = max(overlapping_seg["nominal_end_dt"], curr["end_dt"])
                overlapping_seg["source_orders"].append(curr)
                if curr["cmtrt"] not in overlapping_seg["cmtrt_list"]:
                    overlapping_seg["cmtrt_list"].append(curr["cmtrt"])
                overlapping_seg["dose_raw"] = curr["dose_raw"]
                overlapping_seg["frequency_raw"] = curr["frequency_raw"]
                overlapping_seg["reconciliation_note"] = (
                    f"Reconciled bed-transfer duplicate ({overlap_days}d nominal overlap removed)."
                )
                overlapping_seg["reconciliation_note_zh"] = (
                    f"已核對轉床重複開藥（移除 {overlap_days} 天重疊）。"
                )
                overlapping_seg["anomaly_ids"].append(aid)
                continue

            # Rule 3: Dose / Frequency / Route Titration (Auto-Split EDC Stop/Start)
            if is_titration:
                aid = f"ANM-{anomaly_counter:03d}"
                anomaly_counter += 1
                truncated_end = curr["start_dt"] - timedelta(days=1)
                if truncated_end < overlapping_seg["start_dt"]:
                    truncated_end = overlapping_seg["start_dt"]

                anomalies.append(
                    {
                        "anomaly_id": aid,
                        "type": "DOSE_TITRATION",
                        "severity": "medium",
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "order_ids": [prev_order["order_id"], curr["order_id"]],
                        "cmtrt_pair": [prev_order["cmtrt"], curr["cmtrt"]],
                        "cross_brand_caught": cross_brand,
                        "overlap_days": overlap_days,
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": (
                            f"Dose/frequency/route change detected ({overlap_days}d nominal overlap): "
                            f"{prev_order['dose_raw']} {prev_order['frequency_raw']} ({prev_order['route']}) -> "
                            f"{curr['dose_raw']} {curr['frequency_raw']} ({curr['route']}) starting {curr['start_date']}."
                        ),
                        "summary_zh": (
                            f"偵測到劑量、頻次或途徑調整（原處方尚餘 {overlap_days} 天）：由 "
                            f"{prev_order['dose_raw']} {prev_order['frequency_raw']}（{prev_order['route']}）調整為 "
                            f"{curr['dose_raw']} {curr['frequency_raw']}（{curr['route']}，自 {curr['start_date']} 起）。"
                        ),
                        "recommended_action_en": (
                            f"Split EDC entries: stop previous regimen on {_fmt_date(truncated_end)} "
                            f"and open a new ConMed row on {curr['start_date']}."
                        ),
                        "recommended_action_zh": (
                            f"依臨床試驗 EDC 規範分段登錄：將舊處方結束日（CMENDTC）截斷至 {_fmt_date(truncated_end)}，"
                            f"並於 {curr['start_date']} 新增一筆調整後紀錄。"
                        ),
                    }
                )
                orig_end_dt = overlapping_seg["effective_end_dt"]
                overlapping_seg["effective_end_dt"] = truncated_end
                overlapping_seg["nominal_end_dt"] = truncated_end
                # Reset carry-over accumulator when truncated prior to nominal supply completion
                overlapping_seg["leftover_days_accumulated"] = 0
                overlapping_seg["reconciliation_note"] = (
                    f"Auto-truncated to {_fmt_date(truncated_end)} due to regimen change."
                )
                overlapping_seg["reconciliation_note_zh"] = (
                    f"因劑量或途徑調整，自動將舊處方結束日截斷至 {_fmt_date(truncated_end)}。"
                )
                overlapping_seg["anomaly_ids"].append(aid)

                active_segments.append(
                    {
                        "cmtrt_list": [curr["cmtrt"]],
                        "primary_order": curr,
                        "source_orders": [curr],
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "atc_class": curr["atc_class"],
                        "dose_raw": curr["dose_raw"],
                        "frequency_raw": curr["frequency_raw"],
                        "route": curr["route"],
                        "start_dt": curr["start_dt"],
                        "effective_end_dt": curr["end_dt"],
                        "nominal_end_dt": curr["end_dt"],
                        "total_days_supply": curr["days_supply"],
                        "leftover_days_accumulated": 0,
                        "is_prn": False,
                        "is_stat": False,
                        "reconciliation_note": f"New regimen row initiated on {curr['start_date']}.",
                        "reconciliation_note_zh": f"劑量調整後自 {curr['start_date']} 起啟用新 EDC 紀錄。",
                        "anomaly_ids": [aid],
                    }
                )
                # Preserve standing order tail when a short inpatient bridge (<=3d) sits strictly inside a longer active order
                bridge_days = (curr["end_dt"] - curr["start_dt"]).days + 1
                if (
                    curr["care_setting"] in INPATIENT_SETTINGS
                    and bridge_days <= 3
                    and orig_end_dt > curr["end_dt"]
                ):
                    tail_start = curr["end_dt"] + timedelta(days=1)
                    tail_days = (orig_end_dt - tail_start).days + 1
                    active_segments.append(
                        {
                            "cmtrt_list": list(overlapping_seg["cmtrt_list"]),
                            "primary_order": prev_order,
                            "source_orders": [prev_order],
                            "cmdecod": overlapping_seg["cmdecod"],
                            "atc_code": overlapping_seg["atc_code"],
                            "atc_class": overlapping_seg["atc_class"],
                            "dose_raw": overlapping_seg["dose_raw"],
                            "frequency_raw": overlapping_seg["frequency_raw"],
                            "route": overlapping_seg["route"],
                            "start_dt": tail_start,
                            "effective_end_dt": orig_end_dt,
                            "nominal_end_dt": orig_end_dt,
                            "total_days_supply": tail_days,
                            "leftover_days_accumulated": 0,
                            "is_prn": False,
                            "is_stat": False,
                            "reconciliation_note": (
                                f"Resumed standing regimen ({_fmt_date(tail_start)} to {_fmt_date(orig_end_dt)}) "
                                f"after short {bridge_days}d inpatient bridge."
                            ),
                            "reconciliation_note_zh": (
                                f"短期 {bridge_days} 天住院橋接結束後，續計原常規療程（{_fmt_date(tail_start)} 至 {_fmt_date(orig_end_dt)}）。"
                            ),
                            "anomaly_ids": [aid],
                        }
                    )
                continue

            # Rule 4: Same-Day Same-Setting OR ANY Inpatient Overlap (NEVER stockpile inpatient/OPD-to-WARD UDD orders!)
            is_inpatient_overlap = curr["care_setting"] in INPATIENT_SETTINGS or prev_order["care_setting"] in INPATIENT_SETTINGS
            if (curr["start_dt"] == prev_order["start_dt"] and curr["care_setting"] == prev_order["care_setting"]) or is_inpatient_overlap:
                aid = f"ANM-{anomaly_counter:03d}"
                anomaly_counter += 1
                anomalies.append(
                    {
                        "anomaly_id": aid,
                        "type": "DUPLICATE_ORDER",
                        "severity": "high",
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "order_ids": [prev_order["order_id"], curr["order_id"]],
                        "cmtrt_pair": [prev_order["cmtrt"], curr["cmtrt"]],
                        "cross_brand_caught": cross_brand,
                        "overlap_days": overlap_days,
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": (
                            f"Inpatient/same-setting duplicate or renewed order in {curr['care_setting']} ({overlap_days}d overlap): "
                            f"'{prev_order['cmtrt']}' and '{curr['cmtrt']}' both map to {curr['cmdecod']}. No outpatient stockpiling carry-over applied."
                        ),
                        "summary_zh": (
                            f"住院續開或同日同單位重複醫囑（{curr['care_setting']}，重疊 {overlap_days} 天）："
                            f"「{prev_order['cmtrt']}」與「{curr['cmtrt']}」皆為 {curr['cmdecod']}（住院 UDD 不套用門診餘藥順延）。"
                        ),
                        "recommended_action_en": "Deduplicate into a single continuous EDC row and verify eMAR/pharmacy log.",
                        "recommended_action_zh": "建議核對 eMAR／藥局發藥紀錄後去重合併為單筆連續 EDC 紀錄。",
                    }
                )
                overlapping_seg["effective_end_dt"] = max(overlapping_seg["effective_end_dt"], curr["end_dt"])
                overlapping_seg["nominal_end_dt"] = max(overlapping_seg["nominal_end_dt"], curr["end_dt"])
                overlapping_seg["source_orders"].append(curr)
                if curr["cmtrt"] not in overlapping_seg["cmtrt_list"]:
                    overlapping_seg["cmtrt_list"].append(curr["cmtrt"])
                overlapping_seg["reconciliation_note"] = "Deduplicated inpatient/same-setting overlapping prescription."
                overlapping_seg["reconciliation_note_zh"] = "已去重住院續開或同日重複醫囑（未套用門診順延）。"
                overlapping_seg["anomaly_ids"].append(aid)
                continue

            # Rule 5: Outpatient Early Refill & Leftover Supply Carry-over (OPD chronic prescriptions only)
            leftover_days = overlap_days
            carryover_end_dt = overlapping_seg["effective_end_dt"] + timedelta(days=curr["days_supply"])
            new_total_supply = overlapping_seg["total_days_supply"] + curr["days_supply"]
            union_nominal_end = max(overlapping_seg["nominal_end_dt"], curr["end_dt"])
            nominal_span = max((union_nominal_end - overlapping_seg["start_dt"]).days + 1, 1)
            net_stockpiled_days = max(new_total_supply - nominal_span, 0)
            mpr = round(new_total_supply / nominal_span, 2)

            aid = f"ANM-{anomaly_counter:03d}"
            anomaly_counter += 1
            anomalies.append(
                {
                    "anomaly_id": aid,
                    "type": "EARLY_REFILL_LEFTOVER",
                    "severity": "high" if leftover_days >= 3 else "medium",
                    "cmdecod": curr["cmdecod"],
                    "atc_code": curr["atc_code"],
                    "order_ids": [prev_order["order_id"], curr["order_id"]],
                    "cmtrt_pair": [prev_order["cmtrt"], curr["cmtrt"]],
                    "cross_brand_caught": cross_brand,
                    "overlap_days": overlap_days,
                    "leftover_days": leftover_days,
                    "mpr": mpr,
                    "carryover_end_date": _fmt_date(carryover_end_dt),
                    "summary_en": (
                        f"Outpatient early refill detected: patient returned {leftover_days} days before previous supply ended "
                        f"(MPR={mpr:.2f}). Carry-over extends effective supply to {_fmt_date(carryover_end_dt)}."
                    ),
                    "summary_zh": (
                        f"門診提早回診餘藥重疊：前次藥量尚餘 {leftover_days} 天即再次領藥（MPR={mpr:.2f}）。"
                        f"若計入餘藥順延，預估可服用至 {_fmt_date(carryover_end_dt)}。"
                    ),
                    "recommended_action_en": (
                        f"Carry-over mode: merge into continuous EDC row through {_fmt_date(carryover_end_dt)} "
                        f"after confirming actual pill count / early refill reason in clinic note."
                    ),
                    "recommended_action_zh": (
                        f"餘藥順延模式：合併為連續 EDC 紀錄並順延結束日至 {_fmt_date(carryover_end_dt)}"
                        f"（建議核對門診病歷與實際餘藥清點，不可取代病患服藥紀錄）。"
                    ),
                }
            )

            if carryover_mode == "carryover":
                overlapping_seg["effective_end_dt"] = carryover_end_dt
                overlapping_seg["nominal_end_dt"] = union_nominal_end
                overlapping_seg["total_days_supply"] = new_total_supply
                # Use exact net stockpiled days to avoid quadratic double-counting across >=3 refills
                overlapping_seg["leftover_days_accumulated"] = net_stockpiled_days
                overlapping_seg["source_orders"].append(curr)
                if curr["cmtrt"] not in overlapping_seg["cmtrt_list"]:
                    overlapping_seg["cmtrt_list"].append(curr["cmtrt"])
                overlapping_seg["reconciliation_note"] = (
                    f"Merged outpatient early refill with +{net_stockpiled_days}d net carry-over "
                    f"(estimated end {_fmt_date(carryover_end_dt)})."
                )
                overlapping_seg["reconciliation_note_zh"] = (
                    f"已合併門診提早回診處方並順延淨餘藥 +{net_stockpiled_days} 天"
                    f"（預估用畢日 {_fmt_date(carryover_end_dt)}）。"
                )
                overlapping_seg["anomaly_ids"].append(aid)
            else:
                active_segments.append(
                    {
                        "cmtrt_list": [curr["cmtrt"]],
                        "primary_order": curr,
                        "source_orders": [curr],
                        "cmdecod": curr["cmdecod"],
                        "atc_code": curr["atc_code"],
                        "atc_class": curr["atc_class"],
                        "dose_raw": curr["dose_raw"],
                        "frequency_raw": curr["frequency_raw"],
                        "route": curr["route"],
                        "start_dt": curr["start_dt"],
                        "effective_end_dt": curr["end_dt"],
                        "nominal_end_dt": curr["end_dt"],
                        "total_days_supply": curr["days_supply"],
                        "leftover_days_accumulated": 0,
                        "is_prn": False,
                        "is_stat": False,
                        "reconciliation_note": f"Split mode: flagged {leftover_days}d refill overlap.",
                        "reconciliation_note_zh": f"拆分模式：已標記 {leftover_days} 天提早領藥重疊。",
                        "anomaly_ids": [aid],
                    }
                )

        # Convert active segments to CDISC SDTM CM proposed rows
        for seg in active_segments:
            prior_to_trial = False
            if trial_day1:
                td1 = _parse_date(trial_day1)
                if td1 is not None:
                    prior_to_trial = seg["start_dt"] < td1

            edc_records.append(
                {
                    "edc_id": f"CM-{len(edc_records) + 1:03d}",
                    "cmtrt": seg["cmtrt_list"][0],
                    "source_cmtrt_list": list(seg["cmtrt_list"]),
                    "cmdecod": seg["cmdecod"],
                    "cmclascd": seg["atc_code"],
                    "cmclas": seg["atc_class"],
                    "cmdose": seg["dose_raw"],
                    "cmdosfrq": seg["frequency_raw"],
                    "cmroute": seg["route"],
                    "cmstdtc": _fmt_date(seg["start_dt"]),
                    "cmendtc": _fmt_date(seg["effective_end_dt"]),
                    "cmongo": "N",
                    "prior_to_trial_day1": prior_to_trial,
                    "source_order_ids": [o["order_id"] for o in seg["source_orders"]],
                    "leftover_days": seg["leftover_days_accumulated"],
                    "anomaly_ids": seg["anomaly_ids"],
                    "reconciliation_note": seg["reconciliation_note"],
                    "reconciliation_note_zh": seg["reconciliation_note_zh"],
                }
            )

    # Clean datetime objects before returning JSON-serializable result
    clean_orders = [
        {k: v for k, v in o.items() if k not in ("start_dt", "end_dt")}
        for o in normalized
    ]

    return {
        "normalized_orders": clean_orders,
        "excluded_orders": [
            {k: v for k, v in o.items() if k not in ("start_dt", "end_dt")}
            for o in excluded_orders
        ],
        "anomalies": anomalies,
        "edc_proposals": edc_records,
        "summary": {
            "total_raw_orders": len(all_normalized),
            "total_excluded_orders": len(excluded_orders),
            "total_included_orders": len(clean_orders),
            "total_proposed_edc_rows": len(edc_records),
            "total_anomalies": len(anomalies),
            "cross_brand_duplicates_caught": sum(1 for a in anomalies if a["cross_brand_caught"]),
            "total_leftover_days_detected": (
                sum(seg["leftover_days"] for seg in edc_records)
                if carryover_mode == "carryover"
                else sum(a.get("leftover_days", 0) for a in anomalies)
            ),
        },
    }
