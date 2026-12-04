/**
 * Structured EHR input & protocol configuration types (pure domain layer, zero I/O).
 */

export interface RouteAtcOverride {
  atc_code: string;
  atc_class: string;
  atc_class_zh: string;
}

export interface DrugCatalogEntry {
  cmdecod: string;
  atc_code: string;
  rxcui?: string | null;
  rxcui_tty?: "IN" | "MIN" | null;
  rxnorm_name?: string | null;
  atc_class: string;
  atc_class_zh: string;
  default_indication: string;
  is_non_conmed?: boolean;
  aliases: string[];
  route_atc_overrides?: {
    ophthalmic_otic?: RouteAtcOverride;
    topical?: RouteAtcOverride;
  };
}

export interface RawOrderInput {
  order_id: string;
  drug_name_raw: string;
  dose: string;
  frequency: string;
  route: string;
  start_date: string;
  days_supply: number;
  care_setting: "ER" | "WARD" | "ICU" | "OPD" | string;
  prescriber_dept?: string;
}

export interface AdtTransfer {
  event_id: string;
  event_type: string;
  care_unit: string;
  in_time: string;
  out_time: string;
}

export interface EmarRecord {
  order_id: string;
  first_admin: string;
  last_admin: string;
  doses_given: number;
  status: string;
  note_zh: string;
}

export interface DiagnosisIcd10 {
  icd10: string;
  description: string;
  description_zh: string;
  onset_date: string;
  status: "INDEX_DISEASE" | "CHRONIC_MH" | "NEW_AE" | string;
}

export interface LabVitalRecord {
  date: string;
  item: string;
  value: string;
  flag: "HIGH" | "LOW" | "NORMAL" | string;
  linked_drugs: string[];
}

export interface TrialProtocolConfig {
  protocol_id: string;
  study_drug_keywords: string[];
  premed_ingredients: string[];
  require_same_day_as_ip: boolean;
  ctcae_version?: string;
  exclude_index_disease_therapy?: boolean;
  ctcae_min_ae_grade?: 1 | 2;
  prohibited_ingredients?: string[];
  prohibited_atc_prefixes?: string[];
}

export interface DispenseRecord {
  dispense_id: string;
  order_id: string;
  dispense_date: string;
  quantity_days: number;
  status: "COMPLETED" | "RETURNED_TRANSFER" | "CANCELLED" | string;
  pharmacy_unit: string;
  note_zh: string;
}

export interface ProcedureRecord {
  procedure_id: string;
  date: string;
  code: string;
  description: string;
  description_zh: string;
  unit: string;
  note_zh: string;
}

export interface AllergyRecord {
  allergy_id: string;
  recorded_date: string;
  substance: string;
  reaction: string;
  reaction_zh: string;
  severity: "MILD" | "MODERATE" | "SEVERE" | string;
  status: string;
}

export interface MultiSourceEhrContext {
  adt_transfers?: AdtTransfer[];
  emar_records?: EmarRecord[];
  dispense_records?: DispenseRecord[];
  diagnoses_icd10?: DiagnosisIcd10[];
  labs_vitals?: LabVitalRecord[];
  procedures?: ProcedureRecord[];
  allergies?: AllergyRecord[];
  protocol_config?: TrialProtocolConfig;
}
