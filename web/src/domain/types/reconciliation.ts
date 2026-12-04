/**
 * Normalized orders, temporal anomalies, decision traces, and EDC ConMed proposal types.
 */

export type EdcTriageCategory =
  | "EXCLUDE_NON_CONMED"
  | "MH"
  | "AE"
  | "PROPHYLAXIS"
  | "PENDING_PI_CS_NCS";

export interface NormalizedOrder {
  order_id: string;
  cmtrt: string;
  cmdecod: string;
  atc_code: string;
  rxcui?: string | null;
  atc_class: string;
  atc_class_zh: string;
  matched_alias: string | null;
  default_indication: string;
  is_mapped: boolean;
  is_non_conmed: boolean;
  triage_category: EdcTriageCategory;
  triage_reason_zh: string;
  triage_reason_en: string;
  triage_sources: string[];
  triage_sources_en: string[];
  ctcae_grade: 1 | 2 | 3 | 4 | null;
  ctcae_term: string | null;
  ctcae_rationale_zh: string | null;
  ctcae_rationale_en: string | null;
  is_prohibited?: boolean;
  dose_raw: string;
  dose_value: number | null;
  dose_unit: string;
  orig_dose_value?: number | null;
  orig_dose_unit?: string;
  is_range_or_combo?: boolean;
  daily_dose: number | null;
  frequency_raw: string;
  freq_code: string;
  is_prn: boolean;
  is_stat: boolean;
  route: string;
  care_setting: string;
  prescriber_dept: string;
  start_date: string;
  start_date_partial?: string;
  end_date: string;
  days_supply: number;
}

export type AnomalyType =
  | "ER_TO_WARD_DUPLICATE"
  | "EARLY_REFILL_LEFTOVER"
  | "DOSE_TITRATION"
  | "PRN_STAT_CONTEXTUAL"
  | "DISCHARGE_TRANSITION"
  | "DUPLICATE_ORDER";

export interface RuleCheckItem {
  label_zh: string;
  label_en: string;
  passed: boolean;
  detail_zh: string;
  detail_en: string;
}

export interface MultiSourceCitation {
  source: "CPOE" | "Dispense" | "ADT" | "eMAR" | "Labs/Vitals" | "ICD-10" | "Procedure" | "Allergy";
  text_zh: string;
  text_en: string;
}

export interface DecisionTrace {
  terminology_proof_zh: string;
  terminology_proof_en: string;
  calendar_math_proof_zh: string;
  calendar_math_proof_en: string;
  multi_source_citations: MultiSourceCitation[];
  rule_checks: RuleCheckItem[];
}

export interface ReconciliationAnomaly {
  anomaly_id: string;
  type: AnomalyType;
  severity: "high" | "medium" | "info";
  cmdecod: string;
  atc_code: string;
  order_ids: string[];
  cmtrt_pair: [string, string];
  unit_pair: [string, string];
  order_spans: [
    { order_id: string; unit: string; cmtrt: string; regimen: string; start_date: string; end_date: string; days: number },
    { order_id: string; unit: string; cmtrt: string; regimen: string; start_date: string; end_date: string; days: number }
  ];
  cross_brand_caught: boolean;
  overlap_days: number;
  leftover_days: number;
  mpr: number | null;
  carryover_end_date: string | null;
  overlap_start_date: string;
  overlap_end_date: string;
  summary_en: string;
  summary_zh: string;
  recommended_action_en: string;
  recommended_action_zh: string;
  decision_trace: DecisionTrace;
}

export interface ProposedEdcRow {
  edc_id: string;
  row_key: string;
  cmtrt: string;
  source_cmtrt_list: string[];
  cmdecod: string;
  rxcui?: string | null;
  cmclascd: string;
  cmclas: string;
  cmdose: string;
  cmdose_num: number | null;
  cmdosu: string;
  cmdosfrq: string;
  cmroute: string;
  cmstdtc: string;
  cmendtc: string;
  cmongo: "Y" | "N";
  prior_to_trial_day1: boolean;
  triage_category: Exclude<EdcTriageCategory, "EXCLUDE_NON_CONMED">;
  triage_sources: string[];
  triage_sources_en: string[];
  ctcae_grade: 1 | 2 | 3 | 4 | null;
  ctcae_term: string | null;
  ctcae_rationale_zh: string | null;
  ctcae_rationale_en: string | null;
  is_prohibited?: boolean;
  sae_hospitalization_alert?: boolean;
  structured_indication_hint: string | null;
  source_order_ids: string[];
  leftover_days: number;
  anomaly_ids: string[];
  reconciliation_note: string;
  reconciliation_note_zh: string;
  default_indication: string;
}

export interface SaeHospitalizationEvent {
  date: string;
  end_date?: string;
  care_unit: string;
  reason_zh: string;
  reason_en: string;
}

export interface ReconciliationResult {
  all_triaged_orders: NormalizedOrder[];
  excluded_orders: NormalizedOrder[];
  normalized_orders: NormalizedOrder[];
  anomalies: ReconciliationAnomaly[];
  edc_proposals: ProposedEdcRow[];
  triage_counts: Record<EdcTriageCategory, number>;
  sae_hospitalization_events: SaeHospitalizationEvent[];
  summary: {
    total_raw_orders: number;
    total_excluded_orders: number;
    total_included_orders: number;
    total_proposed_edc_rows: number;
    total_anomalies: number;
    cross_brand_duplicates_caught: number;
    total_leftover_days_detected: number;
  };
}
