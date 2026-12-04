"""
Deterministic EHR-to-EDC Concomitant Medication Reconciliation Engine (zero third-party dependencies).

100% isomorphic with web/src/domain/reconciliation/:
  - Taiwan ROC / Excel slash / partial date parsing
  - 5-field parse_dose & bilingual parse_frequency
  - Formal PO != NG route separation
  - Stage 2 structured EHR triage (Protocol IP, 0-dose eMAR, Pre-med, Procedure, L01, Worsening MH, AE, Pending PI)
  - Rule 1 (PRN/STAT without PRN shadowing), Rule 1.5 (ADT Discharge Transition),
    Rule 2 (Bed-Transfer Duplicate + emarContradicted safety guard),
    Rule 3 (Dose/Freq/Route Titration + <=3d inpatient bridge tail preservation),
    Rule 4 (Inpatient/Same-Day/Returned Duplicate),
    Rule 5 (OPD Early Refill Carry-over + exact union-span MPR + 0-day continuous OPD merge)
"""

from __future__ import annotations

import math
import re
from collections import defaultdict
from datetime import datetime, timezone

from .parsers import (
    add_days,
    diff_days,
    format_iso_date,
    parse_dose,
    parse_frequency,
    parse_iso_date,
    parse_partial_or_full_date,
)
from .sdtm import normalize_cdisc_unit, to_cdisc_freq_code
from .terminology import (
    CANON_FREQ_GROUP,
    INPATIENT_SETTINGS,
    SETTING_PRIORITY,
    normalize_route_group,
    standardize_drug,
)
from .triage import triage_order

_FULL_ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _safe_days_supply(raw_val) -> int:
    if raw_val is None or raw_val == "":
        return 1
    try:
        f = float(raw_val)
        if not math.isfinite(f) or f <= 0:
            return 1
        return max(int(round(f)), 1)
    except (TypeError, ValueError, OverflowError):
        return 1


def _parse_admin_ms(ts: str | None) -> float | None:
    if not ts:
        return None
    norm = ts.strip().replace(" ", "T")
    if len(norm) == 16:
        norm = f"{norm}:00+00:00"
    elif len(norm) == 10:
        norm = f"{norm}T00:00:00+00:00"
    elif norm.endswith("Z"):
        norm = norm[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(norm)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp() * 1000.0
    except ValueError:
        return None


def _is_regimen_different(prev: dict, curr: dict) -> bool:
    r1 = normalize_route_group(prev["route"])
    r2 = normalize_route_group(curr["route"])
    if r1 and r2 and r1 != r2:
        return True
    same_unit = bool(prev["dose_unit"] and curr["dose_unit"] and prev["dose_unit"] == curr["dose_unit"])
    if prev["dose_value"] is not None and curr["dose_value"] is not None and same_unit:
        if abs(prev["dose_value"] - curr["dose_value"]) > 1e-6:
            return True
    f1 = CANON_FREQ_GROUP.get(prev["freq_code"], prev["freq_code"])
    f2 = CANON_FREQ_GROUP.get(curr["freq_code"], curr["freq_code"])
    if f1 != f2:
        if same_unit and prev["daily_dose"] is not None and curr["daily_dose"] is not None:
            if abs(prev["daily_dose"] - curr["daily_dose"]) > 1e-6:
                return True
        elif prev["freq_code"] != "UNKNOWN" and curr["freq_code"] != "UNKNOWN":
            return True
    return False


def _is_care_transition_or_transfer(prev: dict, curr: dict, day_gap: int) -> bool:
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


def _detect_sae_hospitalizations(ehr: dict | None, trial_day1: str | None) -> list[dict]:
    events: list[dict] = []
    for ev in (ehr or {}).get("adt_transfers") or []:
        ev_date = str(ev.get("in_time") or "")[:10]
        ev_out = str(ev.get("out_time") or "")[:10]
        if (
            ev.get("event_type") in ("INPATIENT_ADMIT", "ICU_ADMIT")
            and _FULL_ISO_RE.match(ev_date)
            and (not trial_day1 or ev_date >= trial_day1)
        ):
            events.append(
                {
                    "date": ev_date,
                    "end_date": ev_out if _FULL_ISO_RE.match(ev_out) else None,
                    "care_unit": ev.get("care_unit", ""),
                    "reason_zh": f"試驗期間住院事件（{ev_date} 收治 {ev.get('care_unit', '')}）：依 ICH E2A，住院本身即符合 SAE 嚴重性標準（與 CTCAE 嚴重度分級獨立），須於 PI 獲知起 24 小時內評估 SAE 通報。",
                    "reason_en": f"Post-Day 1 Hospitalization ({ev_date}, {ev.get('care_unit', '')}): inpatient admission independently meets ICH E2A SAE seriousness criteria (distinct from CTCAE severity); evaluate 24h SAE reporting from PI awareness.",
                }
            )
    return events


def _create_segment(
    curr: dict,
    curr_start_dt: datetime,
    curr_end_dt: datetime,
    hint: str | None,
    note_en: str = "No temporal overlap detected.",
    note_zh: str = "無給藥時序重疊。",
    anomaly_ids: list[str] | None = None,
) -> dict:
    return {
        "cmtrt_list": [curr["cmtrt"]],
        "source_orders": [curr],
        "cmdecod": curr["cmdecod"],
        "rxcui": curr.get("rxcui"),
        "atc_code": curr["atc_code"],
        "atc_class": curr["atc_class"],
        "default_indication": curr["default_indication"],
        "triage_category": curr["triage_category"],
        "triage_sources": list(dict.fromkeys(curr["triage_sources"])),
        "triage_sources_en": list(dict.fromkeys(curr["triage_sources_en"])),
        "structured_indication_hint": hint,
        "dose_raw": curr["dose_raw"],
        "dose_value": curr["dose_value"],
        "dose_unit": curr["dose_unit"],
        "frequency_raw": curr["frequency_raw"],
        "route": curr["route"],
        "is_prn": curr["is_prn"],
        "is_stat": curr["is_stat"],
        "start_dt": curr_start_dt,
        "effective_end_dt": curr_end_dt,
        "nominal_end_dt": curr_end_dt,
        "total_days_supply": curr["days_supply"],
        "leftover_days_accumulated": 0,
        "reconciliation_note": note_en,
        "reconciliation_note_zh": note_zh,
        "anomaly_ids": list(anomaly_ids or []),
    }


def _add_unique(lst: list[str], item: str) -> None:
    if item not in lst:
        lst.append(item)


def reconcile_orders(
    raw_orders: list[dict],
    trial_day1: str | None = None,
    carryover_mode: str = "carryover",
    ehr: dict | None = None,
    use_atc_standardization: bool = True,
    use_clinical_rules: bool = True,
    exclude_non_conmed: bool = True,
) -> dict:
    """Run deterministic temporal reconciliation across raw medication orders + structured EHR context."""
    ehr = ehr or {}
    protocol = ehr.get("protocol_config") or {}
    hint_by_order_id: dict[str, str | None] = {}

    ip_dates: set[str] = set()
    for o in raw_orders:
        std = standardize_drug(o.get("drug_name_raw", ""), route=str(o.get("route") or ""))
        raw_low = str(o.get("drug_name_raw") or "").lower()
        is_ip = std["atc_code"] == "STUDY-IP" or (
            not std["is_mapped"]
            and any(kw.strip() and kw.strip().lower() in raw_low for kw in (protocol.get("study_drug_keywords") or []))
        )
        if is_ip and o.get("start_date"):
            d_info = parse_partial_or_full_date(str(o["start_date"]))
            if d_info["valid"]:
                ip_dates.add(d_info["sort_date"])

    all_triaged: list[dict] = []
    for idx, o in enumerate(raw_orders):
        d_info = parse_partial_or_full_date(str(o.get("start_date", "")))
        if not d_info["valid"]:
            continue
        start_dt = d_info["anchor_dt"]
        route_str = str(o.get("route") or "").strip().upper()
        std = standardize_drug(o.get("drug_name_raw", ""), route=route_str)
        if o.get("cmdecod_override"):
            std = dict(std)
            std["cmdecod"] = str(o["cmdecod_override"]).strip().upper()
            std["is_mapped"] = True
        if o.get("atc_code_override"):
            std = dict(std)
            std["atc_code"] = str(o["atc_code_override"]).strip().upper()

        dose_info = parse_dose(str(o.get("dose", "")))
        raw_freq = "QD" if o.get("frequency") is None else str(o.get("frequency"))
        freq_info = parse_frequency(raw_freq)

        if o.get("end_date") and not o.get("days_supply"):
            end_info = parse_partial_or_full_date(str(o["end_date"]))
            end_dt = end_info["anchor_dt"] if end_info["valid"] else start_dt
            days_supply = max(diff_days(end_dt, start_dt) + 1, 1)
        else:
            days_supply = _safe_days_supply(o.get("days_supply"))
            end_dt = add_days(start_dt, days_supply - 1)

        if freq_info["is_stat"]:
            days_supply = 1
            end_dt = start_dt

        d_val = dose_info["value"]
        d_mult = freq_info["daily_multiplier"]
        daily_dose = round(d_val * d_mult, 4) if (d_val is not None and d_mult is not None) else None

        base = {
            "order_id": str(o.get("order_id") or f"ORD-{idx + 1:03d}"),
            "cmtrt": std["cmtrt"],
            "cmdecod": std["cmdecod"],
            "atc_code": std["atc_code"],
            "rxcui": std.get("rxcui"),
            "atc_class": std["atc_class"],
            "atc_class_zh": std["atc_class_zh"],
            "matched_alias": std["matched_alias"],
            "default_indication": std["default_indication"],
            "is_mapped": std["is_mapped"],
            "is_non_conmed": bool(std["is_non_conmed"]),
            "dose_raw": str(o.get("dose") or "").strip(),
            "dose_value": d_val,
            "dose_unit": dose_info["unit"],
            "orig_dose_value": dose_info["orig_value"],
            "orig_dose_unit": dose_info["orig_unit"],
            "is_range_or_combo": dose_info["is_range_or_combo"],
            "daily_dose": daily_dose,
            "frequency_raw": raw_freq.strip(),
            "freq_code": freq_info["base_code"],
            "is_prn": freq_info["is_prn"],
            "is_stat": freq_info["is_stat"],
            "route": route_str,
            "care_setting": str(o.get("care_setting") or "OPD").strip().upper(),
            "prescriber_dept": str(o.get("prescriber_dept") or "").strip(),
            "start_date": format_iso_date(start_dt),
            "start_date_partial": d_info["iso_display"] if d_info["is_partial"] else None,
            "end_date": format_iso_date(end_dt),
            "start_dt": start_dt,
            "end_dt": end_dt,
            "days_supply": days_supply,
        }

        tri = triage_order(base, trial_day1, ehr, ip_dates)
        hint_by_order_id[base["order_id"]] = tri["indication_hint"]
        base.update(
            {
                "is_non_conmed": tri["category"] == "EXCLUDE_NON_CONMED",
                "triage_category": tri["category"],
                "triage_reason_zh": tri["reason_zh"],
                "triage_reason_en": tri["reason_en"],
                "triage_sources": tri["sources_zh"],
                "triage_sources_en": tri["sources_en"],
                "ctcae_grade": tri["ctcae_grade"],
                "ctcae_term": tri["ctcae_term"],
                "ctcae_rationale_zh": tri["ctcae_rationale_zh"],
                "ctcae_rationale_en": tri["ctcae_rationale_en"],
                "is_prohibited": tri["is_prohibited"],
            }
        )
        all_triaged.append(base)

    triage_counts = {
        "EXCLUDE_NON_CONMED": 0,
        "MH": 0,
        "AE": 0,
        "PROPHYLAXIS": 0,
        "PENDING_PI_CS_NCS": 0,
    }
    for o in all_triaged:
        triage_counts[o["triage_category"]] += 1

    if exclude_non_conmed:
        excluded_orders = [o for o in all_triaged if o["triage_category"] == "EXCLUDE_NON_CONMED"]
        normalized = [o for o in all_triaged if o["triage_category"] != "EXCLUDE_NON_CONMED"]
    else:
        excluded_orders = []
        normalized = list(all_triaged)

    sae_hosp_events = _detect_sae_hospitalizations(ehr, trial_day1)
    adt_list = ehr.get("adt_transfers") or []
    emar_map = {e["order_id"]: e for e in (ehr.get("emar_records") or [])}
    dispense_map = {d["order_id"]: d for d in (ehr.get("dispense_records") or [])}
    labs_list = ehr.get("labs_vitals") or []

    groups: dict[str, list[dict]] = defaultdict(list)
    for item in normalized:
        key = item["cmdecod"] if use_atc_standardization else item["cmtrt"].upper()
        groups[key].append(item)

    anomalies: list[dict] = []
    edc_proposals: list[dict] = []
    anomaly_counter = 1

    def _next_aid() -> str:
        nonlocal anomaly_counter
        aid = f"ANM-{anomaly_counter:03d}"
        anomaly_counter += 1
        return aid

    ehr_dates = sorted(
        d
        for d in (
            [str(ev.get("in_time", ""))[:10] for ev in adt_list]
            + [str(ev.get("out_time", ""))[:10] for ev in adt_list]
            + [str(lv.get("date", ""))[:10] for lv in labs_list]
        )
        if _FULL_ISO_RE.match(d)
    )
    latest_ehr_date = ehr_dates[-1] if ehr_dates else ""

    for items in groups.values():
        items.sort(
            key=lambda x: (
                x["start_date"],
                SETTING_PRIORITY.get(x["care_setting"], 9),
                x["order_id"],
            )
        )
        active_segments: list[dict] = []

        for curr in items:
            curr_start_dt = curr["start_dt"]
            curr_end_dt = curr["end_dt"]
            curr_hint = hint_by_order_id.get(curr["order_id"])

            overlapping_seg = None
            if not (curr["is_prn"] or curr["is_stat"]):
                for seg in reversed(active_segments):
                    if not (seg["is_prn"] or seg["is_stat"]) and seg["effective_end_dt"] >= curr_start_dt:
                        overlapping_seg = seg
                        break
            if overlapping_seg is None:
                for seg in reversed(active_segments):
                    if seg["effective_end_dt"] >= curr_start_dt:
                        overlapping_seg = seg
                        break

            if overlapping_seg is None:
                if use_clinical_rules and carryover_mode == "carryover" and not (curr["is_prn"] or curr["is_stat"]) and curr["care_setting"] == "OPD":
                    contiguous_seg = None
                    for seg in reversed(active_segments):
                        prev_ord = seg["source_orders"][-1]
                        if (
                            not (seg["is_prn"] or seg["is_stat"])
                            and prev_ord["care_setting"] == "OPD"
                            and diff_days(curr_start_dt, seg["effective_end_dt"]) == 1
                            and not _is_regimen_different(prev_ord, curr)
                        ):
                            contiguous_seg = seg
                            break
                    if contiguous_seg is not None:
                        contiguous_seg["effective_end_dt"] = curr_end_dt
                        if curr_end_dt > contiguous_seg["nominal_end_dt"]:
                            contiguous_seg["nominal_end_dt"] = curr_end_dt
                        contiguous_seg["total_days_supply"] += curr["days_supply"]
                        contiguous_seg["source_orders"].append(curr)
                        _add_unique(contiguous_seg["cmtrt_list"], curr["cmtrt"])
                        contiguous_seg["reconciliation_note"] = "Merged consecutive on-time outpatient refill (0-day gap)."
                        contiguous_seg["reconciliation_note_zh"] = "已合併準時連續門診續領（無重疊、0 天間隔）。"
                        continue
                active_segments.append(_create_segment(curr, curr_start_dt, curr_end_dt, curr_hint))
                continue

            prev_order = overlapping_seg["source_orders"][-1]
            day_gap = diff_days(curr_start_dt, prev_order["start_dt"])
            overlap_days = diff_days(overlapping_seg["effective_end_dt"], curr_start_dt) + 1
            if curr["start_date"] == prev_order["start_date"]:
                overlap_days = min(
                    diff_days(overlapping_seg["effective_end_dt"], overlapping_seg["start_dt"]) + 1,
                    curr["days_supply"],
                )
            elif curr_end_dt < overlapping_seg["effective_end_dt"]:
                overlap_days = min(overlap_days, curr["days_supply"])

            overlap_end_dt = min(curr_end_dt, overlapping_seg["effective_end_dt"])
            cross_brand = prev_order["cmtrt"].strip().lower() != curr["cmtrt"].strip().lower()
            unit1 = prev_order["prescriber_dept"] or prev_order["care_setting"]
            unit2 = curr["prescriber_dept"] or curr["care_setting"]

            # Baseline 1 / 2 compatibility mode
            if not use_clinical_rules:
                aid = _next_aid()
                naive_type = (
                    "ER_TO_WARD_DUPLICATE"
                    if prev_order["care_setting"] == "ER" and curr["care_setting"] == "WARD"
                    else "EARLY_REFILL_LEFTOVER"
                )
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
                        "leftover_days": overlap_days if naive_type == "EARLY_REFILL_LEFTOVER" else 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "overlap_start_date": curr["start_date"],
                        "overlap_end_date": format_iso_date(overlap_end_dt),
                        "summary_en": f"Naive overlap of {overlap_days} days detected ({naive_type}).",
                        "summary_zh": f"基本規則偵測到 {overlap_days} 天重疊（{naive_type}）。",
                    }
                )
                if curr_end_dt > overlapping_seg["effective_end_dt"]:
                    overlapping_seg["effective_end_dt"] = curr_end_dt
                overlapping_seg["source_orders"].append(curr)
                _add_unique(overlapping_seg["cmtrt_list"], curr["cmtrt"])
                overlapping_seg["anomaly_ids"].append(aid)
                continue

            prev_emar = emar_map.get(prev_order["order_id"])
            curr_emar = emar_map.get(curr["order_id"])
            prev_disp = dispense_map.get(prev_order["order_id"])

            transfer_cands = [
                ev
                for ev in adt_list
                if ev.get("event_type") in ("BED_TRANSFER", "INPATIENT_ADMIT", "ICU_ADMIT")
                and str(ev.get("in_time", ""))[:10] == curr["start_date"]
            ]
            matching_transfer = next(
                (
                    ev
                    for ev in transfer_cands
                    if curr["prescriber_dept"]
                    and (
                        curr["prescriber_dept"].lower() in str(ev.get("care_unit", "")).lower()
                        or str(ev.get("care_unit", "")).lower() in curr["prescriber_dept"].lower()
                    )
                ),
                transfer_cands[0] if transfer_cands else None,
            )

            matching_discharge = None
            for ev in adt_list:
                if ev.get("event_type") != "DISCHARGE":
                    continue
                d_dt = parse_iso_date(str(ev.get("in_time", ""))[:10])
                if d_dt is not None and diff_days(d_dt, curr_start_dt) in (0, 1):
                    matching_discharge = ev
                    break

            matching_lab = next(
                (
                    lv
                    for lv in labs_list
                    if lv.get("flag") != "NORMAL"
                    and curr["cmdecod"] in (lv.get("linked_drugs") or [])
                    and (lv_dt := parse_iso_date(str(lv.get("date", "")))) is not None
                    and abs(diff_days(curr_start_dt, lv_dt)) <= 2
                ),
                None,
            )

            has_prn_stat = prev_order["is_stat"] or prev_order["is_prn"] or curr["is_stat"] or curr["is_prn"]
            is_discharge_rx = (
                prev_order["care_setting"] in ("WARD", "ICU")
                and curr["care_setting"] == "OPD"
                and ("discharge" in unit2.lower() or matching_discharge is not None)
            )
            is_transfer = _is_care_transition_or_transfer(prev_order, curr, day_gap)
            is_titration = _is_regimen_different(prev_order, curr)

            base_anm = {
                "cmdecod": curr["cmdecod"],
                "atc_code": curr["atc_code"],
                "order_ids": [prev_order["order_id"], curr["order_id"]],
                "cmtrt_pair": [prev_order["cmtrt"], curr["cmtrt"]],
                "unit_pair": [unit1, unit2],
                "cross_brand_caught": cross_brand,
                "overlap_days": overlap_days,
                "overlap_start_date": curr["start_date"],
                "overlap_end_date": format_iso_date(overlap_end_dt),
            }

            # Rule 1: PRN / STAT Contextual Exception
            if has_prn_stat:
                aid = _next_aid()
                anomalies.append(
                    {
                        **base_anm,
                        "anomaly_id": aid,
                        "type": "PRN_STAT_CONTEXTUAL",
                        "severity": "info",
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": f"Overlap ({overlap_days}d) involves STAT single-dose or PRN rescue order ({prev_order['frequency_raw']} vs. {curr['frequency_raw']}).",
                        "summary_zh": f"重疊區間（{overlap_days} 天）包含 STAT 單次急用或 PRN 備用醫囑（{prev_order['frequency_raw']} 與 {curr['frequency_raw']}），不納入慢箋重疊藥量順延。",
                    }
                )
                active_segments.append(
                    _create_segment(
                        curr, curr_start_dt, curr_end_dt, curr_hint,
                        "Retained separately as STAT/PRN order.",
                        "依 STAT/PRN 例外分筆登錄。",
                        [aid],
                    )
                )
                continue

            # Rule 1.5: Inpatient-to-Discharge Take-Home Transition
            if is_discharge_rx:
                aid = _next_aid()
                has_adt_d = matching_discharge is not None
                trunc_end = add_days(curr_start_dt, -1) if is_titration else curr_end_dt
                if is_titration and trunc_end < overlapping_seg["start_dt"]:
                    trunc_end = overlapping_seg["start_dt"]
                anomalies.append(
                    {
                        **base_anm,
                        "anomaly_id": aid,
                        "type": "DISCHARGE_TRANSITION",
                        "severity": "medium",
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": f"Inpatient-to-discharge transition ({overlap_days}d nominal overlap on {curr['start_date']}): {'ADT discharge verified' if has_adt_d else 'inferred from unit label'}.",
                        "summary_zh": f"出院帶藥銜接重疊（{overlap_days} 天）：{'已比對 ADT 出院時間' if has_adt_d else '依開立單位為出院帶藥推判'}。",
                    }
                )
                if is_titration:
                    overlapping_seg["effective_end_dt"] = trunc_end
                    overlapping_seg["nominal_end_dt"] = trunc_end
                    overlapping_seg["leftover_days_accumulated"] = 0
                    overlapping_seg["anomaly_ids"].append(aid)
                    overlapping_seg["reconciliation_note_zh"] = f"出院調整劑量，住院段截斷至 {format_iso_date(trunc_end)}。"
                    next_seg = _create_segment(
                        curr, curr_start_dt, curr_end_dt,
                        overlapping_seg["structured_indication_hint"],
                        f"Discharge maintenance regimen through {curr['end_date']}.",
                        f"出院帶藥維持劑量至 {curr['end_date']}。",
                        [aid],
                    )
                    next_seg["triage_category"] = overlapping_seg["triage_category"]
                    next_seg["triage_sources"] = list(overlapping_seg["triage_sources"])
                    next_seg["triage_sources_en"] = list(overlapping_seg["triage_sources_en"])
                    if has_adt_d:
                        _add_unique(next_seg["triage_sources"], "出院動態 (ADT)")
                        _add_unique(next_seg["triage_sources_en"], "ADT Discharge")
                    next_seg["is_prn"] = False
                    next_seg["is_stat"] = False
                    active_segments.append(next_seg)
                else:
                    if curr_end_dt > overlapping_seg["effective_end_dt"]:
                        overlapping_seg["effective_end_dt"] = curr_end_dt
                    if curr_end_dt > overlapping_seg["nominal_end_dt"]:
                        overlapping_seg["nominal_end_dt"] = curr_end_dt
                    overlapping_seg["total_days_supply"] = max(diff_days(curr_start_dt, overlapping_seg["start_dt"]), 0) + curr["days_supply"]
                    overlapping_seg["source_orders"].append(curr)
                    _add_unique(overlapping_seg["cmtrt_list"], curr["cmtrt"])
                    if has_adt_d:
                        _add_unique(overlapping_seg["triage_sources"], "出院動態 (ADT)")
                        _add_unique(overlapping_seg["triage_sources_en"], "ADT Discharge")
                    overlapping_seg["anomaly_ids"].append(aid)
                    overlapping_seg["reconciliation_note"] = (
                        f"Bridged inpatient course + discharge Rx through {curr['end_date']} (ADT verified)."
                        if has_adt_d
                        else f"Bridged inpatient course + discharge Rx through {curr['end_date']} (no ADT record; verify manually)."
                    )
                    overlapping_seg["reconciliation_note_zh"] = (
                        f"已依 ADT 出院時間銜接住院與出院帶藥至 {curr['end_date']}。"
                        if has_adt_d
                        else f"已銜接住院與出院帶藥至 {curr['end_date']}（無 ADT 紀錄，請人工核對出院日）。"
                    )
                continue

            # Rule 2: Bed-Transfer Duplicate + emarContradicted safety guard
            if is_transfer and not is_titration:
                has_adt = matching_transfer is not None
                prev_last_ms = _parse_admin_ms(prev_emar.get("last_admin")) if prev_emar else None
                curr_first_ms = _parse_admin_ms(curr_emar.get("first_admin")) if curr_emar else None
                emar_contradicted = (
                    prev_emar is not None
                    and curr_emar is not None
                    and prev_last_ms is not None
                    and curr_first_ms is not None
                    and prev_last_ms >= curr_first_ms
                    and prev_emar.get("doses_given", 0) > 0
                    and curr_emar.get("doses_given", 0) > 0
                )
                emar_confirmed_stop = (not emar_contradicted) and bool(
                    (prev_emar and re.search(r"STOPPED|HOLD|CANCELLED|NOT_GIVEN", str(prev_emar.get("status", "")), re.IGNORECASE))
                    or (prev_last_ms is not None and curr_first_ms is not None and prev_last_ms < curr_first_ms)
                )

                aid = _next_aid()
                proof_en = (
                    " — ALERT (CONTRADICTED): eMAR shows prior order administered AFTER receiving ward first dose (suspected real bedside double-dosing; escalate to PI!)."
                    if emar_contradicted
                    else " (VERIFIED via ADT transfer + eMAR non-overlapping administration)."
                    if (has_adt and emar_confirmed_stop)
                    else " (ADT transfer verified; eMAR stop proof unavailable — confirm manually)."
                    if has_adt
                    else " (eMAR non-overlap verified; ADT transfer unavailable)."
                    if emar_confirmed_stop
                    else " (CPOE overlap only — ADT/eMAR not available; manual verification required)."
                )
                anomalies.append(
                    {
                        **base_anm,
                        "anomaly_id": aid,
                        "type": "ER_TO_WARD_DUPLICATE",
                        "severity": "high",
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "emar_contradicted": emar_contradicted,
                        "summary_en": f"Bed-transfer duplicate ({overlap_days}d overlap) between {unit1} and {unit2} for {curr['cmdecod']} ({curr['atc_code']}){proof_en}",
                        "summary_zh": f"轉床重複開藥（重疊 {overlap_days} 天）：{unit1} 開立之「{prev_order['cmtrt']}」與轉入 {unit2} 後開立之「{curr['cmtrt']}」時間重疊",
                    }
                )
                if emar_contradicted:
                    _add_unique(overlapping_seg["triage_sources"], "⚠ eMAR 疑似重複給藥（待 PI 核實）")
                    _add_unique(overlapping_seg["triage_sources_en"], "⚠ eMAR Contradicted Double-Dosing (PI Review)")
                    overlapping_seg["reconciliation_note"] = (
                        f"ALERT (CONTRADICTED): eMAR shows overlapping bedside administration ({prev_emar['last_admin']} >= {curr_emar['first_admin']}) — kept separate for PI/CRN safety review (NOT auto-merged)."
                    )
                    overlapping_seg["reconciliation_note_zh"] = (
                        f"⚠ 警告（未自動去重）：eMAR 顯示前筆末次給藥（{prev_emar['last_admin']}）晚於或等同新筆首次給藥（{curr_emar['first_admin']}），保留獨立列供 PI／CRN 核實！"
                    )
                    overlapping_seg["anomaly_ids"].append(aid)
                    sep = _create_segment(
                        curr, curr_start_dt, curr_end_dt,
                        curr_hint or overlapping_seg["structured_indication_hint"],
                        f"ALERT (CONTRADICTED): Kept separate due to eMAR double-dosing conflict ({prev_order['order_id']} vs {curr['order_id']}).",
                        f"⚠ eMAR 證實床邊重複給藥衝突（{prev_order['order_id']} vs {curr['order_id']}），保留獨立列供 PI 評估安全事件。",
                        [aid],
                    )
                    sep["triage_category"] = "AE" if curr["triage_category"] == "AE" else "PENDING_PI_CS_NCS"
                    _add_unique(sep["triage_sources"], "⚠ eMAR 疑似重複給藥（未自動合併）")
                    _add_unique(sep["triage_sources_en"], "⚠ eMAR Contradicted Double-Dosing (Not Merged)")
                    sep["is_prn"] = False
                    sep["is_stat"] = False
                    active_segments.append(sep)
                    continue

                if curr_end_dt > overlapping_seg["effective_end_dt"]:
                    overlapping_seg["effective_end_dt"] = curr_end_dt
                if curr_end_dt > overlapping_seg["nominal_end_dt"]:
                    overlapping_seg["nominal_end_dt"] = curr_end_dt
                overlapping_seg["source_orders"].append(curr)
                if has_adt:
                    _add_unique(overlapping_seg["triage_sources"], "轉床動態 (ADT)")
                    _add_unique(overlapping_seg["triage_sources_en"], "ADT Transfer")
                if emar_confirmed_stop:
                    _add_unique(overlapping_seg["triage_sources"], "護理給藥 (eMAR)")
                    _add_unique(overlapping_seg["triage_sources_en"], "eMAR")
                _add_unique(overlapping_seg["cmtrt_list"], curr["cmtrt"])
                overlapping_seg["reconciliation_note"] = (
                    f"Merged bed-transfer duplicate ({overlap_days}d removed; {'ADT' if has_adt else ''}{'/' if (has_adt and emar_confirmed_stop) else ''}{'eMAR' if emar_confirmed_stop else ''} verified)."
                    if (has_adt or emar_confirmed_stop)
                    else f"Merged bed-transfer duplicate ({overlap_days}d removed; CPOE only — verify eMAR manually)."
                )
                overlapping_seg["reconciliation_note_zh"] = (
                    f"已核對轉床重複開藥（移除 {overlap_days} 天重疊）。"
                )
                overlapping_seg["anomaly_ids"].append(aid)
                continue

            # Rule 3: Dose / Frequency / Route Titration Auto-Split (incl. PO != NG & <=3d inpatient bridge tail)
            if is_titration:
                aid = _next_aid()
                trunc_end = max(add_days(curr_start_dt, -1), overlapping_seg["start_dt"])
                trunc_str = format_iso_date(trunc_end)
                anomalies.append(
                    {
                        **base_anm,
                        "anomaly_id": aid,
                        "type": "DOSE_TITRATION",
                        "severity": "medium",
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": f"Dose/frequency/route change ({overlap_days}d nominal overlap): {prev_order['dose_raw']} {prev_order['frequency_raw']} ({prev_order['route']}) -> {curr['dose_raw']} {curr['frequency_raw']} ({curr['route']}) on {curr['start_date']}.",
                        "summary_zh": f"劑量、頻次或途徑調整（原處方尚餘 {overlap_days} 天）：由 {prev_order['dose_raw']} {prev_order['frequency_raw']}（{prev_order['route']}）變更為 {curr['dose_raw']} {curr['frequency_raw']}（{curr['route']}，自 {curr['start_date']} 起）。",
                    }
                )
                orig_end_dt = overlapping_seg["effective_end_dt"]
                overlapping_seg["effective_end_dt"] = trunc_end
                overlapping_seg["nominal_end_dt"] = trunc_end
                overlapping_seg["leftover_days_accumulated"] = 0
                overlapping_seg["reconciliation_note"] = f"Truncated to {trunc_str} due to regimen adjustment."
                overlapping_seg["reconciliation_note_zh"] = f"因處方調整截斷結束日至 {trunc_str}。"
                overlapping_seg["anomaly_ids"].append(aid)

                next_seg = _create_segment(
                    curr, curr_start_dt, curr_end_dt,
                    curr_hint or overlapping_seg["structured_indication_hint"],
                    f"New EDC row initiated on {curr['start_date']} after regimen adjustment.",
                    f"處方調整後自 {curr['start_date']} 起啟用新紀錄。",
                    [aid],
                )
                if matching_lab:
                    _add_unique(next_seg["triage_sources"], f"{'血壓偏高' if 'Blood Pressure' in matching_lab.get('item', '') else '異常量測'} {matching_lab.get('value', '')}")
                    _add_unique(next_seg["triage_sources_en"], f"{matching_lab.get('item', '')} {matching_lab.get('value', '')}")
                next_seg["is_prn"] = False
                next_seg["is_stat"] = False
                active_segments.append(next_seg)

                bridge_days = diff_days(curr_end_dt, curr_start_dt) + 1
                if curr["care_setting"] in INPATIENT_SETTINGS and bridge_days <= 3 and orig_end_dt > curr_end_dt:
                    tail_start_dt = add_days(curr_end_dt, 1)
                    tail_days = diff_days(orig_end_dt, tail_start_dt) + 1
                    active_segments.append(
                        {
                            "cmtrt_list": list(overlapping_seg["cmtrt_list"]),
                            "source_orders": [prev_order],
                            "cmdecod": overlapping_seg["cmdecod"],
                            "rxcui": overlapping_seg.get("rxcui"),
                            "atc_code": overlapping_seg["atc_code"],
                            "atc_class": overlapping_seg["atc_class"],
                            "default_indication": overlapping_seg["default_indication"],
                            "triage_category": overlapping_seg["triage_category"],
                            "triage_sources": list(overlapping_seg["triage_sources"]),
                            "triage_sources_en": list(overlapping_seg["triage_sources_en"]),
                            "structured_indication_hint": overlapping_seg["structured_indication_hint"],
                            "dose_raw": overlapping_seg["dose_raw"],
                            "dose_value": overlapping_seg["dose_value"],
                            "dose_unit": overlapping_seg["dose_unit"],
                            "frequency_raw": overlapping_seg["frequency_raw"],
                            "route": overlapping_seg["route"],
                            "is_prn": False,
                            "is_stat": False,
                            "start_dt": tail_start_dt,
                            "effective_end_dt": orig_end_dt,
                            "nominal_end_dt": orig_end_dt,
                            "total_days_supply": tail_days,
                            "leftover_days_accumulated": 0,
                            "reconciliation_note": f"Resumed standing regimen ({format_iso_date(tail_start_dt)} to {format_iso_date(orig_end_dt)}) after short {bridge_days}d inpatient bridge.",
                            "reconciliation_note_zh": f"短期 {bridge_days} 天住院橋接結束後，續計原常規療程（{format_iso_date(tail_start_dt)} 至 {format_iso_date(orig_end_dt)}）。",
                            "anomaly_ids": [aid],
                        }
                    )
                continue

            # Rule 4: Inpatient / Same-Day / Returned Dispense Duplicate
            is_inpatient_overlap = prev_order["care_setting"] in INPATIENT_SETTINGS or curr["care_setting"] in INPATIENT_SETTINGS
            prev_returned = bool(prev_disp and re.search(r"RETURNED_TRANSFER|CANCELLED", str(prev_disp.get("status", "")), re.IGNORECASE))
            if (curr["start_date"] == prev_order["start_date"] and prev_order["care_setting"] == curr["care_setting"]) or is_inpatient_overlap or prev_returned:
                aid = _next_aid()
                anomalies.append(
                    {
                        **base_anm,
                        "anomaly_id": aid,
                        "type": "DUPLICATE_ORDER",
                        "severity": "high",
                        "leftover_days": 0,
                        "mpr": None,
                        "carryover_end_date": None,
                        "summary_en": (
                            f"Inpatient renewed/overlapping order in {unit2} ({overlap_days}d overlap). Outpatient stockpiling carry-over is disabled for inpatient UDD orders."
                            if is_inpatient_overlap
                            else f"Same-day duplicate or returned order in {unit2} ({overlap_days}d overlap)."
                        ),
                        "summary_zh": (
                            f"住院續開或同單位重疊醫囑（{unit2}，重疊 {overlap_days} 天；住院單一劑量給藥不套用門診餘藥順延）。"
                            if is_inpatient_overlap
                            else f"同日同單位重複開藥或前筆已退藥（{unit2}，重疊 {overlap_days} 天）。"
                        ),
                    }
                )
                if curr_end_dt > overlapping_seg["effective_end_dt"]:
                    overlapping_seg["effective_end_dt"] = curr_end_dt
                if curr_end_dt > overlapping_seg["nominal_end_dt"]:
                    overlapping_seg["nominal_end_dt"] = curr_end_dt
                overlapping_seg["source_orders"].append(curr)
                _add_unique(overlapping_seg["cmtrt_list"], curr["cmtrt"])
                overlapping_seg["anomaly_ids"].append(aid)
                continue

            # Rule 5: Outpatient Early Refill Carry-over + exact union-span MPR
            leftover_days = overlap_days
            carryover_end_dt = add_days(overlapping_seg["effective_end_dt"], curr["days_supply"])
            carryover_end_str = format_iso_date(carryover_end_dt)
            new_total_supply = overlapping_seg["total_days_supply"] + curr["days_supply"]
            union_nominal_end = max(curr_end_dt, overlapping_seg["nominal_end_dt"])
            nominal_span = max(diff_days(union_nominal_end, overlapping_seg["start_dt"]) + 1, 1)
            net_stockpiled = max(new_total_supply - nominal_span, 0)
            mpr = round(new_total_supply / nominal_span, 2)
            aid = _next_aid()

            anomalies.append(
                {
                    **base_anm,
                    "anomaly_id": aid,
                    "type": "EARLY_REFILL_LEFTOVER",
                    "severity": "high" if leftover_days >= 3 else "medium",
                    "leftover_days": leftover_days,
                    "mpr": mpr,
                    "carryover_end_date": carryover_end_str,
                    "summary_en": f"Outpatient early refill detected ({leftover_days}d overlapping days' supply; MPR={mpr:.2f}). Estimated carry-over extends supply to {carryover_end_str}.",
                    "summary_zh": f"門診提早回診重疊領藥：前次處方尚餘 {leftover_days} 天即再次領藥（MPR={mpr:.2f}）。預估結束日為 {carryover_end_str}。",
                }
            )
            if carryover_mode == "carryover":
                overlapping_seg["effective_end_dt"] = carryover_end_dt
                overlapping_seg["nominal_end_dt"] = union_nominal_end
                overlapping_seg["total_days_supply"] = new_total_supply
                overlapping_seg["leftover_days_accumulated"] = net_stockpiled
                overlapping_seg["source_orders"].append(curr)
                _add_unique(overlapping_seg["cmtrt_list"], curr["cmtrt"])
                overlapping_seg["reconciliation_note"] = f"Merged outpatient early refill with +{net_stockpiled}d net carry-over (estimated end {carryover_end_str})."
                overlapping_seg["reconciliation_note_zh"] = f"已合併門診提早領藥並計算淨順延 +{net_stockpiled} 天（預估結束日 {carryover_end_str}）。"
                overlapping_seg["anomaly_ids"].append(aid)
            else:
                split_seg = _create_segment(
                    curr, curr_start_dt, curr_end_dt, curr_hint,
                    f"Split by dispense date ({leftover_days}d refill overlap flagged).",
                    f"依領藥日拆分（標記重疊 {leftover_days} 天，未順延）。",
                    [aid],
                )
                split_seg["is_prn"] = False
                split_seg["is_stat"] = False
                active_segments.append(split_seg)

        # Emit standardized ProposedEdcRow records
        for seg in active_segments:
            start_str = format_iso_date(seg["start_dt"])
            prior = bool(trial_day1 and start_str < trial_day1)

            best_ctcae = None
            for so in seg["source_orders"]:
                if so.get("ctcae_grade") is not None:
                    if best_ctcae is None or best_ctcae["ctcae_grade"] < so["ctcae_grade"]:
                        best_ctcae = so

            has_ae = any(so["triage_category"] == "AE" for so in seg["source_orders"])
            has_prohibited = any(bool(so.get("is_prohibited")) for so in seg["source_orders"])
            final_cat = (
                "PROPHYLAXIS"
                if seg["triage_category"] == "PROPHYLAXIS"
                else ("AE" if has_ae else seg["triage_category"])
            )
            best_ae_hint = next(
                (hint_by_order_id.get(so["order_id"]) for so in seg["source_orders"] if so["triage_category"] == "AE" and hint_by_order_id.get(so["order_id"])),
                seg["structured_indication_hint"],
            )
            source_order_ids = [so["order_id"] for so in seg["source_orders"]]
            row_key = "+".join(sorted(source_order_ids))

            is_minor_prn = seg["is_prn"] and ((best_ctcae["ctcae_grade"] if best_ctcae else 1) <= 1) and final_cat != "AE"
            sae_triggered = (not is_minor_prn) and final_cat in ("AE", "PENDING_PI_CS_NCS") and any(
                (in_dt := parse_iso_date(ev["date"])) is not None
                and add_days(in_dt, -1) <= seg["start_dt"] <= add_days(parse_iso_date(ev["end_date"]) or add_days(in_dt, 3), 1)
                for ev in sae_hosp_events
            )

            first_src = seg["source_orders"][0]
            last_src = seg["source_orders"][-1]
            is_range_or_combo = bool(first_src.get("is_range_or_combo"))
            export_unit = normalize_cdisc_unit(first_src.get("orig_dose_unit") or seg["dose_unit"])
            export_num = (
                (first_src["orig_dose_value"] if first_src.get("orig_dose_value") is not None else seg["dose_value"])
                if (not is_range_or_combo and export_unit)
                else None
            )
            display_start = first_src.get("start_date_partial") or start_str
            cdisc_freq = to_cdisc_freq_code(last_src.get("freq_code") or first_src.get("freq_code") or "", seg["is_prn"], seg["is_stat"])

            seg_end_out = format_iso_date(seg["effective_end_dt"])
            is_ongoing = bool(first_src.get("start_date_partial") and seg["total_days_supply"] >= 14) or bool(
                latest_ehr_date
                and (final_cat == "MH" or (final_cat == "PENDING_PI_CS_NCS" and last_src.get("care_setting") == "OPD"))
                and last_src.get("care_setting") == "OPD"
                and not seg["is_prn"]
                and not seg["is_stat"]
                and seg["total_days_supply"] >= 21
                and seg_end_out > latest_ehr_date
            )

            edc_proposals.append(
                {
                    "edc_id": f"CM-{len(edc_proposals) + 1:03d}",
                    "row_key": row_key,
                    "cmtrt": seg["cmtrt_list"][0],
                    "source_cmtrt_list": list(seg["cmtrt_list"]),
                    "cmdecod": seg["cmdecod"],
                    "rxcui": seg.get("rxcui") or first_src.get("rxcui"),
                    "cmclascd": seg["atc_code"],
                    "cmclas": seg["atc_class"],
                    "cmdose": seg["dose_raw"],
                    "cmdose_num": export_num,
                    "cmdosu": export_unit if export_num is not None else "",
                    "cmdosfrq": cdisc_freq or seg["frequency_raw"],
                    "cmroute": seg["route"],
                    "cmstdtc": display_start,
                    "cmendtc": "" if is_ongoing else seg_end_out,
                    "cmongo": "Y" if is_ongoing else "N",
                    "prior_to_trial_day1": prior,
                    "triage_category": final_cat,
                    "triage_sources": list(seg["triage_sources"]),
                    "triage_sources_en": list(seg["triage_sources_en"]),
                    "ctcae_grade": None if final_cat in ("MH", "PROPHYLAXIS") else (best_ctcae["ctcae_grade"] if best_ctcae else None),
                    "ctcae_term": None if final_cat in ("MH", "PROPHYLAXIS") else (best_ctcae["ctcae_term"] if best_ctcae else None),
                    "ctcae_rationale_zh": None if final_cat in ("MH", "PROPHYLAXIS") else (best_ctcae["ctcae_rationale_zh"] if best_ctcae else None),
                    "ctcae_rationale_en": None if final_cat in ("MH", "PROPHYLAXIS") else (best_ctcae["ctcae_rationale_en"] if best_ctcae else None),
                    "is_prohibited": has_prohibited,
                    "sae_hospitalization_alert": sae_triggered,
                    "structured_indication_hint": best_ae_hint,
                    "source_order_ids": source_order_ids,
                    "leftover_days": seg["leftover_days_accumulated"],
                    "anomaly_ids": seg["anomaly_ids"],
                    "reconciliation_note": seg["reconciliation_note"],
                    "reconciliation_note_zh": seg["reconciliation_note_zh"],
                    "default_indication": seg["default_indication"],
                }
            )

    def _strip_dt(order: dict) -> dict:
        return {k: v for k, v in order.items() if k not in ("start_dt", "end_dt")}

    return {
        "all_triaged_orders": [_strip_dt(o) for o in all_triaged],
        "excluded_orders": [_strip_dt(o) for o in excluded_orders],
        "normalized_orders": [_strip_dt(o) for o in normalized],
        "anomalies": anomalies,
        "edc_proposals": edc_proposals,
        "triage_counts": triage_counts,
        "sae_hospitalization_events": sae_hosp_events,
        "summary": {
            "total_raw_orders": len(all_triaged),
            "total_excluded_orders": len(excluded_orders),
            "total_included_orders": len(normalized),
            "total_proposed_edc_rows": len(edc_proposals),
            "total_anomalies": len(anomalies),
            "cross_brand_duplicates_caught": sum(1 for a in anomalies if a.get("cross_brand_caught")),
            "total_leftover_days_detected": (
                sum(r["leftover_days"] for r in edc_proposals)
                if carryover_mode == "carryover"
                else sum(a.get("leftover_days") or 0 for a in anomalies)
            ),
        },
    }
