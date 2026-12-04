/**
 * Internal state types and pure regimen/transfer predicates for temporal reconciliation.
 */

import { EdcTriageCategory, NormalizedOrder } from "../types";
import { CANON_FREQ_GROUP, INPATIENT_SETTINGS, normalizeRouteGroup } from "../terminology";

export type IncludedTriageCategory = Exclude<EdcTriageCategory, "EXCLUDE_NON_CONMED">;

export interface ActiveSegment {
  cmtrt_list: string[];
  source_orders: NormalizedOrder[];
  cmdecod: string;
  rxcui?: string | null;
  atc_code: string;
  atc_class: string;
  default_indication: string;
  triage_category: IncludedTriageCategory;
  triage_sources: Set<string>;
  triage_sources_en: Set<string>;
  structured_indication_hint: string | null;
  dose_raw: string;
  dose_value: number | null;
  dose_unit: string;
  frequency_raw: string;
  route: string;
  is_prn: boolean;
  is_stat: boolean;
  start_dt: Date;
  effective_end_dt: Date;
  nominal_end_dt: Date;
  total_days_supply: number;
  leftover_days_accumulated: number;
  reconciliation_note: string;
  reconciliation_note_zh: string;
  anomaly_ids: string[];
}

/**
 * Detect whether route group (PO != NG formally separated), dose strength, or scheduled frequency changed.
 */
export function isRegimenDifferent(prev: NormalizedOrder, curr: NormalizedOrder): boolean {
  const r1 = normalizeRouteGroup(prev.route);
  const r2 = normalizeRouteGroup(curr.route);
  if (r1 && r2 && r1 !== r2) return true;

  const sameUnit = Boolean(prev.dose_unit && curr.dose_unit && prev.dose_unit === curr.dose_unit);
  if (
    prev.dose_value !== null &&
    curr.dose_value !== null &&
    sameUnit &&
    Math.abs(prev.dose_value - curr.dose_value) > 1e-6
  ) {
    return true;
  }

  const f1 = CANON_FREQ_GROUP[prev.freq_code] || prev.freq_code;
  const f2 = CANON_FREQ_GROUP[curr.freq_code] || curr.freq_code;
  if (f1 !== f2) {
    if (sameUnit && prev.daily_dose !== null && curr.daily_dose !== null) {
      if (Math.abs(prev.daily_dose - curr.daily_dose) > 1e-6) return true;
    } else if (prev.freq_code !== "UNKNOWN" && curr.freq_code !== "UNKNOWN") {
      return true;
    }
  }
  return false;
}

/** Detect inpatient care-setting transition (ER/WARD/ICU) or inter-ward transfer within <= 5 days. */
export function isCareTransitionOrTransfer(
  prev: NormalizedOrder,
  curr: NormalizedOrder,
  dayGap: number
): boolean {
  if (dayGap > 5) return false;
  if (INPATIENT_SETTINGS.has(prev.care_setting) && INPATIENT_SETTINGS.has(curr.care_setting)) {
    if (prev.care_setting !== curr.care_setting) return true;
    if (
      prev.care_setting === "WARD" &&
      curr.care_setting === "WARD" &&
      prev.prescriber_dept &&
      curr.prescriber_dept &&
      prev.prescriber_dept.toLowerCase() !== curr.prescriber_dept.toLowerCase()
    ) {
      return true;
    }
  }
  return false;
}

export function createSegmentFromOrder(
  curr: NormalizedOrder,
  currStartDt: Date,
  currEndDt: Date,
  hint: string | null,
  noteEn = "No temporal overlap detected.",
  noteZh = "無給藥時序重疊。",
  anomalyIds: string[] = []
): ActiveSegment {
  return {
    cmtrt_list: [curr.cmtrt],
    source_orders: [curr],
    cmdecod: curr.cmdecod,
    rxcui: curr.rxcui ?? null,
    atc_code: curr.atc_code,
    atc_class: curr.atc_class,
    default_indication: curr.default_indication,
    triage_category: curr.triage_category as IncludedTriageCategory,
    triage_sources: new Set(curr.triage_sources),
    triage_sources_en: new Set(curr.triage_sources_en),
    structured_indication_hint: hint,
    dose_raw: curr.dose_raw,
    dose_value: curr.dose_value,
    dose_unit: curr.dose_unit,
    frequency_raw: curr.frequency_raw,
    route: curr.route,
    is_prn: curr.is_prn,
    is_stat: curr.is_stat,
    start_dt: currStartDt,
    effective_end_dt: currEndDt,
    nominal_end_dt: currEndDt,
    total_days_supply: curr.days_supply,
    leftover_days_accumulated: 0,
    reconciliation_note: noteEn,
    reconciliation_note_zh: noteZh,
    anomaly_ids: anomalyIds,
  };
}
