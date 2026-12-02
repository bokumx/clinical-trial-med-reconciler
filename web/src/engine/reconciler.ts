/**
 * Multi-Source EHR-to-EDC Concomitant Medication Reconciliation Engine.
 *
 * Cross-references heterogeneous hospital EHR tables (mirroring Taiwan HIS & MIMIC-IV v3.1):
 *   1. CPOE Raw Orders (messy unsorted prescriptions)
 *   2. ADT Transfers (ER admission, Ward bed transfers, ICU transfers, Discharge timestamps)
 *   3. eMAR Records (actual bedside administration & discontinuation upon transfer)
 *   4. ICD-10 Problem List (chronic pre-baseline MH vs. acute post-Day 1 AE diagnoses)
 *   5. Abnormal Labs & Vitals (BP, BT, WBC, K+, NT-proBNP corroborating titrations & AE meds)
 *
 * Zero label leakage: discrepancies are proven via structured multi-source cross-referencing.
 */

import drugCatalogData from "../data/drugDictionary.json";

export interface DrugCatalogEntry {
  cmdecod: string;
  atc_code: string;
  atc_class: string;
  atc_class_zh: string;
  default_indication: string;
  is_non_conmed?: boolean;
  aliases: string[];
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
  premed_ingredients: string[]; // Standardized CMDECOD names allowed as Protocol Pre-medication
  require_same_day_as_ip: boolean;
  ctcae_version?: string; // e.g. "NCI-CTCAE v5.0"
  exclude_index_disease_therapy?: boolean; // Exclude baseline/index malignancy chemo (ATC L01, <= Day 1) from AE misreporting
  ctcae_min_ae_grade?: 1 | 2; // Default 2: Suspected Grade >= 2 -> AE signal; Grade 1 / uncorroborated PRN -> Pending PI
  prohibited_ingredients?: string[]; // Optional Protocol prohibited ConMed ingredients (PD alert)
  prohibited_atc_prefixes?: string[]; // Optional Protocol prohibited ATC prefixes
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
  row_key: string; // Stable key derived from sorted source_order_ids (prevents override drift across modes)
  cmtrt: string;
  source_cmtrt_list: string[];
  cmdecod: string;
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

export interface ReconciliationResult {
  all_triaged_orders: NormalizedOrder[];
  excluded_orders: NormalizedOrder[];
  normalized_orders: NormalizedOrder[]; // Included ConMed orders only
  anomalies: ReconciliationAnomaly[];
  edc_proposals: ProposedEdcRow[];
  triage_counts: Record<EdcTriageCategory, number>;
  sae_hospitalization_events: Array<{ date: string; care_unit: string; reason_zh: string; reason_en: string }>;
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

const DRUG_CATALOG = drugCatalogData as DrugCatalogEntry[];

interface CompiledAlias {
  alias: string;
  regex: RegExp | null;
  entry: DrugCatalogEntry;
}

function compileAliasTier(entries: DrugCatalogEntry[]): CompiledAlias[] {
  const list: CompiledAlias[] = [];
  for (const entry of entries) {
    for (const alias of entry.aliases) {
      const low = alias.toLowerCase();
      const isAscii = /^[\x00-\x7F]+$/.test(low);
      const escaped = low.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      list.push({
        alias: low,
        // Guard 'asa' so '5-ASA' / '4-ASA' (Mesalamine) NEVER miscodes as ASPIRIN
        regex: isAscii
          ? low === "asa"
            ? /(?<![a-z0-9-])asa(?![a-z0-9])/i
            : new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i")
          : null,
        entry,
      });
    }
  }
  list.sort((a, b) => b.alias.length - a.alias.length);
  return list;
}

const COMBO_ALIASES = compileAliasTier(
  DRUG_CATALOG.filter((e) => !e.is_non_conmed && e.cmdecod.includes(" / "))
);
const ACTIVE_SINGLE_ALIASES = compileAliasTier(
  DRUG_CATALOG.filter((e) => !e.is_non_conmed && !e.cmdecod.includes(" / "))
);
const NON_CONMED_ALIASES = compileAliasTier(
  DRUG_CATALOG.filter((e) => Boolean(e.is_non_conmed))
);

const NON_DRUG_SLASH_TOKENS = new Set([
  "n", "s", "ns", "mg", "ml", "mcg", "ug", "gm", "iu", "meq", "mmol", "l",
  "po", "ng", "iv", "im", "sc", "sq", "pr", "sl", "inh", "top", "ophth",
  "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "capsules",
  "inj", "amp", "vial", "soln", "susp", "cream", "oint", "gel", "drops",
  "f", "c", "fc", "sr", "xr", "er", "cr", "dr", "ec", "hcl", "hbr", "na", "k",
  "d5w", "d5ns", "lr", "flush", "diluent", "oral", "normal", "saline",
  "sodium", "chloride", "dextrose", "water", "sterile", "day", "hr", "hrs",
]);

const NON_DRUG_HYPHEN_TOKENS = new Set([
  ...NON_DRUG_SLASH_TOKENS,
  "extended", "delayed", "sustained", "controlled", "modified", "immediate",
  "release", "coated", "film", "sugar", "enteric", "slow", "fast", "rapid",
  "long", "short", "acting", "single", "multi", "high", "low", "extra",
  "strength", "dose", "doses", "filled", "prefilled", "ready", "once", "twice",
  "daily", "weekly", "anti", "non", "beta", "alpha", "mono", "poly", "ultra",
  "mini", "micro", "plus", "forte", "max", "free", "pack", "bag", "syringe",
  "infusion", "injection", "solution", "suspension", "shampoo", "lotion",
  "ointment", "patch", "spray", "inhaler", "powder", "elixir", "syrup",
  "potassium", "calcium", "magnesium", "sulfate", "phosphate", "citrate",
  "tartrate", "succinate", "maleate", "mesylate", "fumarate", "besylate",
  "hydrochloride", "monohydrate", "dihydrate", "trihydrate", "anhydrous",
  "sublingual", "chewable", "dispersible", "pediatric", "adult", "iso", "isotonic",
]);

const UNMAPPED_COMBO_BRANDS = [
  "脂脈優", "可得安穩", "維妥力", "百穩健",
  "cozaar plus", "cozaar xq", "concor plus", "exforge hct",
  "hyzaar", "sevikar", "caduet", "entresto", "symbicort", "seretide", "advair",
];

const ADMIXTURE_VEHICLE_RE =
  /(?:\b(?:in|with)\b|\+)\s*(?:\d+(?:\.\d+)?%\s*)?(?:sodium\s+chloride|normal\s+saline|n\/s|ns\b|d5w|dextrose)/i;

const STANDALONE_DILUENT_RE =
  /^\s*(?:0\.9%\s*)?(?:sodium\s+chloride|normal\s+saline|n\/s|ns|生理食鹽水)(?:\s*0\.9%)?(?:[\s,\-/()]*(?:flush|diluent|iv|injection|lock|bag|amp|ampoule|vial|syringe|solution|soln|iso|isotonic|\d+(?:\.\d+)?\s*(?:ml|l|cc|%|mg)))*[\s)]*$/i;

const LARGE_VOLUME_FLUID_RE = /\b(?:[5-9]\d{2}|\d{4,})\s*ml\b|\b[1-9](?:\.\d+)?\s*l\b/i;

const OPHTHALMIC_OTIC_RE = /\b(?:eye|ophth|ophthalmic|ear|otic|eye\s+drops?|ear\s+drops?)\b|眼藥水|點眼|耳滴劑/i;
const TOPICAL_FORM_RE = /\b(?:cream|shampoo|gel|foam|lotion|oint|ointment|topical|scalp)\b|洗髮|藥膏|乳膏|凝膠|外用/i;
const OPHTHALMIC_ROUTES = new Set(["OPHTH", "OPHTHALMIC", "OU", "OD", "OS", "EYE", "OTIC", "EAR", "AU", "AD", "AS"]);
const TOPICAL_ROUTES = new Set(["TOP", "TOPICAL", "TP", "SKIN", "DERM", "EXT"]);
const SYSTEMIC_ROUTES = new Set(["PO", "ORAL", "NG", "PO/NG", "IV", "IVPB", "IV DRIP", "IV PUSH", "INTRAVENOUS", "IM", "SC", "SQ"]);

function isUnmappedCombinationDrug(lowerName: string): boolean {
  // 1. Known unmapped fixed-dose combo brands & 'Co-' prefix combos (e.g., 'Co-Diovan', 'Cozaar Plus', '脂脈優')
  for (const brand of UNMAPPED_COMBO_BRANDS) {
    if (/^[\x00-\x7F]+$/.test(brand)) {
      const esc = brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`, "i").test(lowerName)) return true;
    } else if (lowerName.includes(brand)) {
      return true;
    }
  }
  if (/(?<![a-z])co-[a-z]{3,}/i.test(lowerName)) {
    return true;
  }

  // 2. HCT/HCTZ combo ONLY when co-occurring with another active drug token (NEVER block solo HCTZ/Hydrochlorothiazide!)
  if (/\b(?:hct|hctz|hydrochlorothiazide)\b/i.test(lowerName)) {
    const words = lowerName.match(/[a-z]{3,}/g) || [];
    const others = words.filter(
      (tok) =>
        !NON_DRUG_HYPHEN_TOKENS.has(tok) &&
        tok !== "hct" &&
        tok !== "hctz" &&
        tok !== "hydrochlorothiazide" &&
        tok !== "dichlotride"
    );
    if (others.length > 0) return true;
  }

  // 3. Strip inline strengths (e.g., 'Oxycodone 5mg / Acetaminophen 325mg') before slash/plus check
  const cleaned = lowerName.replace(ADMIXTURE_VEHICLE_RE, "");
  const cleanedNoDose = cleaned
    .replace(/\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b/gi, " ")
    .replace(/\s+/g, " ");

  const reSlash = /([a-z]{3,})\s*(?:\/|\+)\s*([a-z]{3,})/g;
  let m: RegExpExecArray | null;
  while ((m = reSlash.exec(cleanedNoDose)) !== null) {
    if (!NON_DRUG_SLASH_TOKENS.has(m[1]) && !NON_DRUG_SLASH_TOKENS.has(m[2])) {
      return true;
    }
  }

  // 4. Hyphenated two-drug combos (e.g., 'Acetaminophen-Hydrocodone', 'Fluticasone-Salmeterol', 'Ticarcillin-Clavulanate')
  const reHyphen = /(?<![a-z])([a-z]{4,})-([a-z]{4,})(?![a-z])/g;
  while ((m = reHyphen.exec(cleaned)) !== null) {
    if (!NON_DRUG_HYPHEN_TOKENS.has(m[1]) && !NON_DRUG_HYPHEN_TOKENS.has(m[2])) {
      return true;
    }
  }
  return false;
}

const FREQ_TO_DAILY: Record<string, number> = {
  "TIDAC+HS": 4, "TIDPC+HS": 4, "AC+HS": 4, "PC+HS": 4, QIDAC: 4, QIDPC: 4,
  QID: 4, Q6H: 4,
  TIDAC: 3, TIDPC: 3, TID: 3, Q8H: 3,
  BIDAC: 2, BIDPC: 2, BID: 2, Q12H: 2,
  QDAC: 1, QDPC: 1, QD: 1, QDAY: 1, DAILY: 1, QHS: 1, HS: 1, QAM: 1, QPM: 1, Q24H: 1,
  Q4H: 6, Q3H: 8, Q2H: 12,
  QOD: 0.5, Q48H: 0.5, Q3D: 1 / 3, Q72H: 1 / 3,
  TIW: 3 / 7, MWF: 3 / 7, BIW: 2 / 7, QW: 1 / 7, Q2W: 1 / 14, Q3W: 1 / 21, Q4W: 1 / 28,
  OD: 1, STAT: 1, ST: 1, ONCE: 1, NOW: 1,
};

const CANON_FREQ_GROUP: Record<string, string> = {
  QD: "QD", Q24H: "QD", DAILY: "QD", QDAY: "QD", OD: "QD", QAM: "QD", QPM: "QD",
  QHS: "QHS", HS: "QHS",
  BID: "BID", Q12H: "BID",
  TID: "TID", Q8H: "TID",
  QID: "QID", Q6H: "QID",
  QOD: "QOD", Q48H: "QOD",
  Q3D: "Q3D", Q72H: "Q3D",
};

const INPATIENT_SETTINGS = new Set(["ER", "WARD", "ICU"]);

const SETTING_PRIORITY: Record<string, number> = { ER: 0, WARD: 1, ICU: 2, OPD: 3 };

// ATC prefix -> ICD-10 prefix clinical correspondence for structured EHR triage
const ATC_TO_ICD_PREFIXES: Record<string, string[]> = {
  C08: ["I10", "I11", "I48"], // CCB -> HTN / AFib
  C01: ["I48", "I50"], // Cardiac glycosides -> AFib / HF
  C09: ["I10", "I11", "I50"], // ARB/ACEi -> HTN/HF
  C07: ["I10", "I25", "I48", "I50"], // Beta-blocker -> CAD/HTN/AFib/HF
  C03: ["I50", "R60", "I10"], // Diuretic -> HF/Edema/HTN
  A10: ["E11", "E10", "R73"], // Antidiabetic -> DM / Prediabetes
  C10: ["E78"], // Statin -> Hyperlipidemia
  B01: ["I25", "I63", "I48"], // Antiplatelet/Anticoag -> CAD/AFib
  A02: ["K21", "K29", "K25"], // PPI/H2 -> GERD/Gastritis
  J01: ["N39", "J18", "J01", "J06", "L03"], // Antibiotics -> UTI/Pneumonia/Sinusitis/Cellulitis
  A12: ["E87"], // Electrolytes -> Hypokalemia
  R06: ["L27", "L50", "J30"], // Antihistamines -> Drug rash/Urticaria/Rhinitis
  N02: ["R50", "M54", "N39"], // Analgesics/Antipyretics -> Fever/Pain
  M01: ["M54", "R52", "M19"], // NSAIDs -> Pain/Arthritis
  L01: ["C34", "C61", "C50", "D07"], // Antineoplastics -> Cancer / Carcinoma
};

// ATC prefix -> SNOMED-CT / English text concept keywords (bridges FHIR SNOMED-CT without ICD-10!)
const ATC_TO_CONDITION_KEYWORDS: Record<string, string[]> = {
  C08: ["hypertension", "atrial fibrillation", "arrhythmia", "angina", "高血壓", "心房顫動"],
  C01: ["atrial fibrillation", "heart failure", "arrhythmia", "心房顫動", "心臟衰竭"],
  C09: ["hypertension", "heart failure", "高血壓", "心臟衰竭"],
  C07: ["hypertension", "atrial fibrillation", "coronary", "heart failure", "tachycardia", "心房顫動", "冠狀動脈"],
  C03: ["heart failure", "edema", "hypertension", "overload", "心臟衰竭", "水腫"],
  A10: ["diabetes", "prediabetes", "hyperglycemia", "糖尿病"],
  C10: ["hyperlipidemia", "dyslipidemia", "cholesterol", "高血脂"],
  B01: ["atrial fibrillation", "coronary", "thrombosis", "stroke", "冠狀動脈", "心房顫動"],
  A02: ["reflux", "gerd", "gastritis", "ulcer", "dyspepsia", "胃食道逆流", "胃炎"],
  J01: ["sinusitis", "infection", "pneumonia", "bronchitis", "otitis", "pharyngitis", "uti", "cellulitis", "sepsis", "泌尿道感染", "肺炎", "鼻竇炎"],
  A12: ["hypokalemia", "potassium", "低血鉀"],
  R06: ["rash", "eruption", "urticaria", "allergic", "rhinitis", "pruritus", "皮疹", "過敏"],
  R03: ["asthma", "copd", "bronchospasm", "wheezing", "氣喘"],
  N02: ["fever", "pyrexia", "pain", "headache", "發燒", "疼痛"],
  M01: ["pain", "arthritis", "sprain", "osteoarthritis", "inflammation", "疼痛", "關節炎"],
  L01: ["carcinoma", "neoplasm", "cancer", "malignant", "tumor", "lymphoma", "leukemia", "癌", "腫瘤"],
  H03: ["hypothyroidism", "thyroid", "甲狀腺"],
  N05: ["anxiety", "insomnia", "seizure", "panic", "焦慮", "失眠"],
  N06: ["depression", "anxiety", "憂鬱", "焦慮"],
};

const INDEX_DISEASE_RE = /(carcinoma|neoplasm|cancer|malignant|nsclc|adenocarcinoma|tumor|leukemia|lymphoma|惡性腫瘤|肺癌|攝護腺)/i;

/**
 * Dynamically classify every Diagnosis/Condition relative to the active Trial Day 1.
 * Guarantees 100% consistency between Stage 1 Diagnoses and Stage 2/4 Medication Triage.
 */
export function classifyDiagnosesByTrialDay1(
  diagnoses: DiagnosisIcd10[],
  trialDay1?: string
): DiagnosisIcd10[] {
  return diagnoses.map((dx) => {
    const isNeoplasm = INDEX_DISEASE_RE.test(`${dx.description} ${dx.description_zh}`);
    if (dx.status === "INDEX_DISEASE") {
      return dx;
    }
    if (!trialDay1) {
      return isNeoplasm ? { ...dx, status: "INDEX_DISEASE" } : dx;
    }
    const onset = (dx.onset_date || "").trim();
    // P0 FIX: Undated FHIR Conditions ('UNKNOWN' or non-ISO) MUST NEVER be lexically compared ('U' > '2') into NEW_AE!
    if (!onset || !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(onset)) {
      return { ...dx, status: isNeoplasm ? "INDEX_DISEASE" : dx.status === "NEW_AE" ? "NEW_AE" : "CHRONIC_MH" };
    }
    if (onset.length === 4) {
      return onset < trialDay1.slice(0, 4)
        ? { ...dx, status: isNeoplasm ? "INDEX_DISEASE" : "CHRONIC_MH" }
        : { ...dx, status: dx.status || "CHRONIC_MH" };
    }
    if (onset < trialDay1) {
      return { ...dx, status: isNeoplasm ? "INDEX_DISEASE" : "CHRONIC_MH" };
    }
    return { ...dx, status: "NEW_AE" };
  });
}

function estimateCtcaeV5(
  ord: {
    cmdecod: string;
    atc_code: string;
    route: string;
    care_setting: string;
    is_prn: boolean;
    is_stat: boolean;
  },
  matchedDx: DiagnosisIcd10 | undefined,
  matchedLab: LabVitalRecord | undefined,
  isUncorroborated: boolean
): {
  grade: 1 | 2 | 3 | 4;
  term: string;
  rationale_zh: string;
  rationale_en: string;
} {
  const dxDesc = matchedDx?.description || "";
  const dxLower = dxDesc.toLowerCase();
  const labItem = matchedLab?.item.toLowerCase() || "";
  const labVal = matchedLab?.value || "";

  // Derive standardized MedDRA / CTCAE v5.0 reference term (single concept, never raw drug name if avoidable)
  let term = dxDesc || "Unspecified Clinical Event (PI Review)";
  if (dxLower.includes("urinary tract") || matchedDx?.icd10.startsWith("N39")) term = "Urinary tract infection";
  else if (dxLower.includes("sinusitis")) term = "Sinusitis";
  else if (dxLower.includes("pneumonia")) term = "Lung infection";
  else if (dxLower.includes("hypokalemia") || labItem.includes("potassium")) term = "Hypokalemia";
  else if (dxLower.includes("rash") || dxLower.includes("eruption")) term = "Rash maculo-papular";
  else if (dxLower.includes("heart failure") || dxLower.includes("edema")) term = "Heart failure";
  else if (dxLower.includes("hypertension") || labItem.includes("blood pressure")) term = "Hypertension";
  else if (labItem.includes("temperature") || dxLower.includes("fever")) term = "Fever";
  else if (ord.cmdecod === "LORAZEPAM" || ord.cmdecod === "ZOLPIDEM") term = "Insomnia";
  else if (ord.atc_code.startsWith("M01") || ord.atc_code.startsWith("N02")) term = "Pain";

  // Grade 1: Uncorroborated mild/PRN or asymptomatic observation (PI medical review required)
  if (isUncorroborated) {
    return {
      grade: 1,
      term,
      rationale_zh: `AI 輔助訊號（疑似 CTCAE v5.0 Grade 1）：無對應新診斷或異常檢驗之輔助用藥，須由 PI 進行醫療判定（是否列為 AE 及分級）`,
      rationale_en: `AI Triage Signal (Suspected CTCAE v5.0 Grade 1): supportive Rx without objective dx/lab; requires PI medical determination`,
    };
  }

  // Parse numeric lab/vital thresholds strictly (eliminating regex edge-case blindspots like SpO2 <80% or DBP >=100)
  let severeBp = false;
  if (labItem.includes("blood pressure")) {
    const bpMatch = labVal.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
    if (bpMatch) {
      const sbp = parseFloat(bpMatch[1]);
      const dbp = parseFloat(bpMatch[2]);
      if (sbp >= 160 || dbp >= 100) severeBp = true;
    }
  }

  let severeHypoxia = false;
  if (labItem.includes("spo2") || labItem.includes("oxygen")) {
    // Extract SpO2 value specifically so composite strings like 'Low UO 450 mL/24h · SpO2 91%' NEVER grab 450!
    const spo2Match =
      labVal.match(/(?:spo2|o2\s*sat|oxygen)[^0-9]{0,12}(\d+(?:\.\d+)?)/i) ||
      labVal.match(/(\d+(?:\.\d+)?)\s*%/) ||
      labVal.match(/(\d+(?:\.\d+)?)/);
    if (spo2Match && parseFloat(spo2Match[1]) < 88) {
      severeHypoxia = true;
    }
  }

  let hypoKGrade: 0 | 2 | 3 | 4 = 0;
  if (labItem.includes("potassium")) {
    const kMatch = labVal.match(/(\d+(?:\.\d+)?)/);
    if (kMatch) {
      const kVal = parseFloat(kMatch[1]);
      if (kVal < 2.5) hypoKGrade = 4;
      else if (kVal < 3.0) hypoKGrade = 3;
      else if (kVal < 3.5) hypoKGrade = 2;
    }
  }

  if (hypoKGrade === 4) {
    return {
      grade: 4,
      term,
      rationale_zh: `AI 輔助訊號（疑似 CTCAE v5.0 Grade 4 危及生命：血鉀 ${labVal} < 2.5 mmol/L）— 須由 PI 緊急確認並評估 SAE 通報`,
      rationale_en: `AI Triage Signal (Suspected CTCAE v5.0 Grade 4 Life-Threatening: K+ ${labVal} < 2.5 mmol/L) — urgent PI confirmation & SAE check`,
    };
  }

  // Note: Do NOT auto-assign Grade 3 solely because care_setting === "ICU" (avoids false SAE alerts on mild ICU supportive meds!)
  const isHospitalized = ord.care_setting === "ER" || ord.care_setting === "WARD" || ord.care_setting === "ICU";
  const isIv = normalizeRouteGroup(ord.route) === "IV";
  const acuteInfectionHospitalized =
    (ord.atc_code.startsWith("J01") || dxLower.includes("infection") || dxLower.includes("pneumonia") || dxLower.includes("sepsis")) &&
    isHospitalized;
  const heartFailureHospitalized = (dxLower.includes("heart failure") || ord.atc_code.startsWith("C03")) && isHospitalized;

  if (
    severeBp ||
    severeHypoxia ||
    hypoKGrade === 3 ||
    acuteInfectionHospitalized ||
    heartFailureHospitalized ||
    (isHospitalized && isIv && Boolean(matchedDx))
  ) {
    const driverZh = severeBp
      ? `血壓達 ≥160/100 mmHg（${labVal}）`
      : severeHypoxia
      ? `血氧飽和度 <88%（${labVal}）`
      : hypoKGrade === 3
      ? `血鉀 <3.0 mmol/L（${labVal}）`
      : acuteInfectionHospitalized
      ? "急性感染致急診／住院處置"
      : heartFailureHospitalized
      ? "心衰竭惡化致住院／利尿處置"
      : "住院靜脈給藥介入";
    const driverEn = severeBp
      ? `BP >= 160/100 mmHg (${labVal})`
      : severeHypoxia
      ? `SpO2 < 88% (${labVal})`
      : hypoKGrade === 3
      ? `K+ < 3.0 mmol/L (${labVal})`
      : acuteInfectionHospitalized
      ? "Acute infection requiring ER/inpatient care"
      : heartFailureHospitalized
      ? "Decompensated heart failure inpatient therapy"
      : "Inpatient IV intervention";
    return {
      grade: 3,
      term,
      rationale_zh: `AI 輔助訊號（疑似 CTCAE v5.0 Grade 3：${driverZh}）— 嚴重程度與是否屬 SAE 須由 PI 進行最終醫療裁定`,
      rationale_en: `AI Triage Signal (Suspected CTCAE v5.0 Grade 3: ${driverEn}) — final grading & SAE seriousness require PI determination`,
    };
  }

  return {
    grade: 2,
    term,
    rationale_zh: `AI 輔助訊號（疑似 CTCAE v5.0 Grade 2：具對應診斷或客觀異常且有處方醫療介入）— 最終分級須由 PI 確認`,
    rationale_en: `AI Triage Signal (Suspected CTCAE v5.0 Grade 2: corroborated dx/lab with prescription therapy) — PI confirmation required`,
  };
}

/** Strict calendar validation (prevents JS Date.UTC rollover & trailing garbage such as '2026-03-14GARBAGE'). */
export function parseIsoDate(dateStr: string): Date {
  const s = (dateStr || "").trim().toUpperCase();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y < 1900 || y > 2100) return new Date(NaN);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) {
      return dt;
    }
    return new Date(NaN);
  }
  return new Date(NaN);
}

/**
 * Parse full or ISO-8601 partial date ('2020', '2020-04', '2020-UNK-UNK', '2020-04-UNK'),
 * plus Taiwan Excel slash dates ('2026/3/1', '2026/03/01') and ROC dates ('115/03/01' -> '2026-03-01').
 */
export function parsePartialOrFullDate(rawStr: string): {
  anchorDt: Date;
  isoDisplay: string;
  isPartial: boolean;
} {
  let s = (rawStr || "").trim().toUpperCase();
  // Normalize Taiwan ROC dates ('115/03/01' or '115-3-1' -> '2026-03-01') and Excel slash/unpadded dates ('2026/3/1' -> '2026-03-01')
  const rocMatch = s.match(/^(\d{2,3})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
  if (rocMatch) {
    const rocY = Number(rocMatch[1]);
    if (rocY >= 50 && rocY <= 200) {
      s = `${rocY + 1911}-${rocMatch[2].padStart(2, "0")}-${rocMatch[3].padStart(2, "0")}`;
    }
  } else {
    const flexFull = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
    if (flexFull) {
      s = `${flexFull[1]}-${flexFull[2].padStart(2, "0")}-${flexFull[3].padStart(2, "0")}`;
    }
  }

  const full = parseIsoDate(s);
  if (!Number.isNaN(full.getTime())) {
    return { anchorDt: full, isoDisplay: formatIsoDate(full), isPartial: false };
  }
  const ym = s.match(/^(\d{4})[\/\-](\d{1,2})(?:-UNK)?$/);
  if (ym) {
    const y = Number(ym[1]);
    const mo = Number(ym[2]);
    if (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12) {
      const moStr = String(mo).padStart(2, "0");
      return {
        anchorDt: new Date(Date.UTC(y, mo - 1, 1)),
        isoDisplay: `${ym[1]}-${moStr}`,
        isPartial: true,
      };
    }
  }
  const yr = s.match(/^(\d{4})(?:-UNK(?:-UNK)?)?$/);
  if (yr) {
    const y = Number(yr[1]);
    if (y >= 1900 && y <= 2100) {
      return {
        anchorDt: new Date(Date.UTC(y, 0, 1)),
        isoDisplay: yr[1],
        isPartial: true,
      };
    }
  }
  return { anchorDt: new Date(NaN), isoDisplay: "", isPartial: false };
}

export function formatIsoDate(dt: Date): string {
  if (Number.isNaN(dt.getTime())) return "";
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(dt: Date, days: number): Date {
  return new Date(dt.getTime() + days * 86400000);
}

export function diffDays(endDt: Date, startDt: Date): number {
  return Math.round((endDt.getTime() - startDt.getTime()) / 86400000);
}

function matchAliasTier(lower: string, tier: CompiledAlias[]): { alias: string; entry: DrugCatalogEntry } | null {
  for (const item of tier) {
    const matched = item.regex ? item.regex.test(lower) : lower.includes(item.alias);
    if (matched) return { alias: item.alias, entry: item.entry };
  }
  return null;
}

export function standardizeDrug(rawName: string, route = "") {
  const rawClean = (rawName || "").trim();
  const lower = rawClean.toLowerCase();
  const routeUpper = (route || "").trim().toUpperCase();

  const buildHit = (alias: string, entry: DrugCatalogEntry) => {
    let atc_code = entry.atc_code;
    let atc_class = entry.atc_class;
    let atc_class_zh = entry.atc_class_zh;
    if (entry.cmdecod === "DEXAMETHASONE") {
      const isOphthRoute = OPHTHALMIC_ROUTES.has(routeUpper);
      const isOphthName = OPHTHALMIC_OTIC_RE.test(lower) && !lower.includes("oral") && !SYSTEMIC_ROUTES.has(routeUpper);
      if (isOphthRoute || isOphthName) {
        atc_code = "S01BA01";
        atc_class = "Ophthalmological Corticosteroids";
        atc_class_zh = "眼科／耳科局部類固醇";
      }
    } else if (entry.cmdecod === "KETOCONAZOLE") {
      const isTopRoute = TOPICAL_ROUTES.has(routeUpper);
      const isTopName = TOPICAL_FORM_RE.test(lower) && !SYSTEMIC_ROUTES.has(routeUpper);
      if (isTopRoute || isTopName) {
        atc_code = "D01AC08";
        atc_class = "Imidazole Derivatives (Topical Antifungal — Non-Systemic)";
        atc_class_zh = "外用唑類抗黴菌藥（非全身性）";
      }
    }
    return {
      cmtrt: rawClean,
      cmdecod: entry.cmdecod,
      atc_code,
      atc_class,
      atc_class_zh,
      matched_alias: alias,
      default_indication: entry.default_indication,
      is_mapped: true,
      is_non_conmed: Boolean(entry.is_non_conmed),
    };
  };

  // Phase 1: Dedicated multi-ingredient combo entries (check raw & strength-stripped for 'Oxycodone 5mg / Acetaminophen 325mg')
  let comboHit = matchAliasTier(lower, COMBO_ALIASES);
  if (!comboHit && (lower.includes("/") || lower.includes("+"))) {
    const strippedForCombo = lower
      .replace(/\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b/gi, " ")
      .replace(/\s+/g, " ");
    comboHit = matchAliasTier(strippedForCombo, COMBO_ALIASES);
  }
  if (comboHit) return buildHit(comboHit.alias, comboHit.entry);

  // Phase 1.5: Unmapped fixed-dose combo guard (never silently drop 2nd active ingredient, never block solo HCTZ!)
  const unmappedCombo = isUnmappedCombinationDrug(lower);

  // Phase 2: Active single-ingredient drugs (checked BEFORE flush/diluent so IV admixtures are NEVER deleted!)
  if (!unmappedCombo) {
    const activeHit = matchAliasTier(lower, ACTIVE_SINGLE_ALIASES);
    if (activeHit) return buildHit(activeHit.alias, activeHit.entry);
  }

  // Phase 3: Non-ConMed exclusions (Study IP always; saline ONLY if standalone flush/small diluent, never >=500mL fluid!)
  const nonCmHit = matchAliasTier(lower, NON_CONMED_ALIASES);
  if (nonCmHit) {
    if (nonCmHit.entry.atc_code === "STUDY-IP") {
      return buildHit(nonCmHit.alias, nonCmHit.entry);
    }
    if (
      !ADMIXTURE_VEHICLE_RE.test(lower) &&
      STANDALONE_DILUENT_RE.test(lower) &&
      !LARGE_VOLUME_FLUID_RE.test(lower)
    ) {
      return buildHit(nonCmHit.alias, nonCmHit.entry);
    }
  }

  // Phase 4: Clean fallback stripping strength+unit AND standalone dosage-form tokens
  const stripped = rawClean
    .replace(
      /(?<![a-z0-9])(?:\d+(?:\.\d+)?|\.\d+)(?:\/(?:\d+(?:\.\d+)?|\.\d+))?\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)(?![a-z0-9])/gi,
      ""
    )
    .replace(
      /(?<![a-z0-9])(?:tab|tabs|tablet|tablets|cap|caps|capsule|capsules|amp|ampoule|vial|inj|injection|syrup|susp|suspension|soln|solution|oral|ivpb|iv|po|f\.c\.|f\.c|fc|s\.r\.|s\.r|sr|x\.r\.|x\.r|xr|e\.r\.|e\.r|er)(?![a-z0-9])/gi,
      ""
    )
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s.\-/()]+|[\s.\-/()]+$/g, "");

  return {
    cmtrt: rawClean,
    cmdecod: (stripped || rawClean).toUpperCase(),
    atc_code: "UNMAPPED",
    atc_class: unmappedCombo
      ? "Unmapped Combination Product (Manual WHO Drug Coding Required)"
      : "Unmapped Formulary Item (Manual WHO Drug Coding Required)",
    atc_class_zh: unmappedCombo
      ? "未收錄複方藥品（需人工拆分／WHO Drug 編碼）"
      : "未收錄品項（需人工 WHO Drug 編碼）",
    matched_alias: null,
    default_indication: "Unspecified — Review Chart",
    is_mapped: false,
    is_non_conmed: false,
  };
}

export function parseDose(doseStr: string): {
  value: number | null;
  unit: string;
  origValue: number | null;
  origUnit: string;
  isRangeOrCombo: boolean;
} {
  const cleaned = (doseStr || "").trim().replace(/,/g, "");
  if (!cleaned) return { value: null, unit: "", origValue: null, origUnit: "", isRangeOrCombo: false };

  // 1. Dosage-form fraction FIRST — NO trailing \b after CJK/# so '1/2 顆', '1/2 錠', '1/2 tablets', '1/2#' ALL return 0.5!
  const mFrac = cleaned.match(
    /^\s*(\d+)\s*\/\s*(\d+)\s*(tablets?|tabs?|capsules?|caps?|pills?|pcs?|vials?|amps?|#|顆|粒|錠)(?![a-zA-Z])/i
  );
  if (mFrac && parseFloat(mFrac[2]) > 0) {
    const v = Number((parseFloat(mFrac[1]) / parseFloat(mFrac[2])).toFixed(6));
    const rawU = mFrac[3].toLowerCase();
    const uMap: Record<string, string> = {
      tablet: "tab", tablets: "tab", tabs: "tab",
      capsule: "cap", capsules: "cap", caps: "cap",
      pills: "pill", vials: "vial", amps: "amp",
    };
    const u = uMap[rawU] || rawU;
    return { value: v, unit: u, origValue: v, origUnit: u, isRangeOrCombo: false };
  }

  // 2. Concentration with explicit numeric denominator (e.g., '1 g/100 mL', '250 mg/5 mL')
  const mConc = cleaned.match(
    /((?:\d+(?:\.\d+)?|\.\d+))\s*(mg|mcg|ug|µg|μg|g|gm|iu|meq|mmol)\s*\/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*(ml|l)\b/i
  );
  if (mConc) {
    let val = parseFloat(mConc[1]);
    let numU = mConc[2].toLowerCase();
    const denV = mConc[3];
    const denU = mConc[4].toLowerCase();
    const origV = val;
    const origU = `${numU}/${denV}${denU}`;
    if (numU === "g" || numU === "gm") {
      val = Number((val * 1000).toFixed(6));
      numU = "mg";
    } else if (numU === "mcg" || numU === "ug" || numU === "µg" || numU === "μg") {
      val = Number((val / 1000).toFixed(6));
      numU = "mg";
    }
    return { value: val, unit: `${numU}/${denV}${denU}`, origValue: origV, origUnit: origU, isRangeOrCombo: false };
  }

  let val: number | null = null;
  let unit = "";
  let isRangeOrCombo = false;

  // 3. Range dose (supports '5-10 mg', '5–10 mg', '5～10 mg', '5 mg - 10 mg', '5 to 10 mg')
  const mRange = cleaned.match(
    /((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?(?:[-~–—～]|\bto\b)\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:\/[a-zA-Z]+)?)?/i
  );
  if (mRange) {
    val = parseFloat(mRange[2]);
    unit = (mRange[3] || "").toLowerCase();
    isRangeOrCombo = true;
  } else {
    // 4. Combo dose (supports '500/125 mg' AND '875 mg/125 mg')
    const mCombo = cleaned.match(
      /((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?\/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+)/
    );
    if (mCombo) {
      val = parseFloat(mCombo[1]);
      unit = mCombo[3].toLowerCase();
      isRangeOrCombo = true;
    } else {
      const m = cleaned.match(/((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:\/[a-zA-Z]+)?)?/);
      if (!m) return { value: null, unit: cleaned.toLowerCase(), origValue: null, origUnit: cleaned.toLowerCase(), isRangeOrCombo: false };
      val = parseFloat(m[1]);
      unit = (m[2] || "").toLowerCase();
      if (unit === "to") unit = "";
    }
  }

  const origValue = val;
  const origUnit = unit;
  if (unit === "g" || unit === "gm" || unit === "gram" || unit === "grams") {
    return { value: Number((val * 1000).toFixed(6)), unit: "mg", origValue, origUnit: "g", isRangeOrCombo };
  }
  if (unit === "mcg" || unit === "ug" || unit === "µg" || unit === "μg") {
    return { value: Number((val / 1000).toFixed(6)), unit: "mg", origValue, origUnit: "ug", isRangeOrCombo };
  }
  return { value: val, unit, origValue, origUnit, isRangeOrCombo };
}

export function parseFrequency(freqStr: string) {
  const raw = (freqStr || "").trim().toUpperCase();
  const is_prn = raw.includes("PRN") || raw.includes("必要") || raw.includes("AS NEEDED");

  let base_code = "UNKNOWN";
  let daily_multiplier: number | null = null;
  let isChronicPhrase = false;

  // 1. Multi-word & bilingual standing frequencies FIRST (so 'ONCE DAILY' / '1X/DAY' is NEVER truncated to 1d STAT!)
  if (
    /\b(?:ONCE\s+(?:A\s+)?DAY|ONCE\s+DAILY|1X\s*\/\s*D(?:AY)?|1X\s+DAILY)\b/.test(raw) ||
    raw.includes("每日一次") ||
    raw.includes("一天一次")
  ) {
    base_code = "QD";
    daily_multiplier = 1;
    isChronicPhrase = true;
  } else if (
    /\b(?:ONCE\s+(?:A\s+)?WEEK|ONCE\s+WEEKLY|1X\s*\/\s*W(?:K|EEK)?|1X\s+WEEKLY)\b/.test(raw) ||
    raw.includes("每週一次")
  ) {
    base_code = "QW";
    daily_multiplier = Number((1 / 7).toFixed(4));
    isChronicPhrase = true;
  } else if (
    /\b(?:TWICE\s+(?:A\s+)?DAY|TWICE\s+DAILY|2X\s*\/\s*D(?:AY)?|2X\s+DAILY)\b/.test(raw) ||
    raw.includes("每日兩次") ||
    raw.includes("每日二次") ||
    raw.includes("一天兩次")
  ) {
    base_code = "BID";
    daily_multiplier = 2;
    isChronicPhrase = true;
  } else if (
    /\b(?:THREE\s+TIMES\s+(?:A\s+)?DAY|THREE\s+TIMES\s+DAILY|3X\s*\/\s*D(?:AY)?|3X\s+DAILY)\b/.test(raw) ||
    raw.includes("每日三次") ||
    raw.includes("一天三次")
  ) {
    base_code = "TID";
    daily_multiplier = 3;
    isChronicPhrase = true;
  } else if (
    /\b(?:FOUR\s+TIMES\s+(?:A\s+)?DAY|FOUR\s+TIMES\s+DAILY|4X\s*\/\s*D(?:AY)?|4X\s+DAILY)\b/.test(raw) ||
    raw.includes("每日四次") ||
    raw.includes("一天四次")
  ) {
    base_code = "QID";
    daily_multiplier = 4;
    isChronicPhrase = true;
  } else if (raw.includes("每週一三五") || /(?<![A-Z0-9])M-W-F(?![A-Z0-9])/.test(raw)) {
    base_code = "TIW";
    daily_multiplier = Number((3 / 7).toFixed(4));
    isChronicPhrase = true;
  } else if (raw.includes("EVERY OTHER DAY")) {
    base_code = "QOD";
    daily_multiplier = 0.5;
    isChronicPhrase = true;
  } else {
    // Check Q\d+H FIRST so '1 DROP OD Q4H' maps to Q4H (6/d), not OD (1/d)
    const mQh = raw.match(/(?<![A-Z0-9])Q(\d+)(?:-\d+)?H(?![A-Z0-9])/);
    if (mQh) {
      const hrs = Math.max(parseInt(mQh[1], 10), 1);
      base_code = `Q${hrs}H`;
      daily_multiplier = Number((24 / hrs).toFixed(4));
    } else {
      for (const [code, mult] of Object.entries(FREQ_TO_DAILY)) {
        if (code === "STAT" || code === "ST" || code === "ONCE" || code === "NOW") continue;
        const esc = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(?<![A-Z0-9])${esc}(?![A-Z0-9])`);
        if (re.test(raw)) {
          base_code =
            code === "TIDAC+HS" || code === "TIDPC+HS" || code === "AC+HS" || code === "PC+HS" || code === "QIDAC" || code === "QIDPC"
              ? "QID"
              : code === "TIDAC" || code === "TIDPC"
              ? "TID"
              : code === "BIDAC" || code === "BIDPC"
              ? "BID"
              : code === "QDAC" || code === "QDPC" || code === "QDAY" || code === "DAILY"
              ? "QD"
              : code === "MWF"
              ? "TIW"
              : code;
          daily_multiplier = mult;
          break;
        }
      }
    }
  }

  // 2. STAT detection ONLY when NOT a chronic phrase and NOT 'STAT THEN Q8H' / '1ST DOSE STAT' / 'Q12H X1 DAY'
  const hasStandingSchedule =
    base_code !== "UNKNOWN" &&
    (isChronicPhrase ||
      /\b(?:THEN|FOLLOWED\s+BY|1ST\s+DOSE|FIRST\s+DOSE|LOADING)\b/.test(raw) ||
      /\bX1\s*DAY\b/.test(raw));
  const is_stat =
    !hasStandingSchedule &&
    (/(?<![A-Z0-9])(STAT|ST|ONCE|NOW|X1|1X)(?![A-Z0-9])/.test(raw) ||
      raw.includes("單次") ||
      raw.includes("立即"));

  if (is_stat) {
    base_code = "STAT";
    daily_multiplier = 1;
  } else if (is_prn && base_code === "UNKNOWN") {
    base_code = "PRN";
    daily_multiplier = null;
  }
  return { base_code, daily_multiplier, is_prn, is_stat };
}

function normalizeRouteGroup(route: string): string {
  const r = (route || "").trim().toUpperCase();
  if (!r) return "";
  if (r === "PO" || r === "PO/NG" || r === "NG" || r === "ORAL" || r === "BY MOUTH") return "PO";
  if (r === "IV" || r === "IV DRIP" || r === "IVPB" || r === "IV PUSH" || r === "INTRAVENOUS") return "IV";
  if (r === "SC" || r === "SQ" || r === "SUBQ" || r === "SUBCUTANEOUS") return "SC";
  if (r === "IM" || r === "INTRAMUSCULAR") return "IM";
  if (r === "INH" || r === "IH" || r === "NEB" || r === "INHALATION") return "INH";
  if (r === "TOP" || r === "TP" || r === "TOPICAL") return "TOP";
  return r;
}

function isRegimenDifferent(prev: NormalizedOrder, curr: NormalizedOrder): boolean {
  const r1 = normalizeRouteGroup(prev.route);
  const r2 = normalizeRouteGroup(curr.route);
  if (r1 && r2 && r1 !== r2) {
    return true;
  }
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

function isCareTransitionOrTransfer(prev: NormalizedOrder, curr: NormalizedOrder, dayGap: number): boolean {
  if (dayGap > 5) return false;
  const acuteSettings = new Set(["ER", "WARD", "ICU"]);
  if (acuteSettings.has(prev.care_setting) && acuteSettings.has(curr.care_setting)) {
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

/**
 * Stage 2: Automated Multi-Source EDC Triage Classifier.
 * Uses ATC class, Trial Day 1, ICD-10 Problem List, Labs/Vitals, and Care Setting to separate
 * messy hospital orders into EDC ConMed buckets (EXCLUDE / MH / AE / PROPHYLAXIS / PRN).
 */
function triageOrder(
  ord: Omit<
    NormalizedOrder,
    | "triage_category"
    | "triage_reason_zh"
    | "triage_reason_en"
    | "triage_sources"
    | "triage_sources_en"
    | "ctcae_grade"
    | "ctcae_term"
    | "ctcae_rationale_zh"
    | "ctcae_rationale_en"
    | "is_prohibited"
  >,
  trialDay1: string | undefined,
  ehr: MultiSourceEhrContext | undefined,
  ipDates: Set<string>
): {
  category: EdcTriageCategory;
  reason_zh: string;
  reason_en: string;
  sources_zh: string[];
  sources_en: string[];
  indicationHint: string | null;
  ctcae_grade: 1 | 2 | 3 | 4 | null;
  ctcae_term: string | null;
  ctcae_rationale_zh: string | null;
  ctcae_rationale_en: string | null;
  is_prohibited: boolean;
} {
  const noCtcae = {
    ctcae_grade: null as 1 | 2 | 3 | 4 | null,
    ctcae_term: null as string | null,
    ctcae_rationale_zh: null as string | null,
    ctcae_rationale_en: null as string | null,
  };
  const protocol = ehr?.protocol_config;
  const excludeIndexTherapy = protocol?.exclude_index_disease_therapy !== false;
  const ctcaeMinAeGrade = protocol?.ctcae_min_ae_grade ?? 2;
  const rawLower = ord.cmtrt.toLowerCase();
  // Guard: never delete a known mapped ConMed (e.g., 'Ondansetron 8mg (pre-IP-2026)') just because note mentions IP code!
  const isProtocolIp =
    ord.atc_code === "STUDY-IP" ||
    (!ord.is_mapped &&
      Boolean(
        protocol?.study_drug_keywords?.some(
          (kw) => kw.trim().length > 0 && rawLower.includes(kw.trim().toLowerCase())
        )
      ));

  // Check Protocol Prohibited Medication list (supports multi-ingredient combos via ' / ' split!)
  const decodComponents = ord.cmdecod.split(" / ").map((c) => c.trim().toUpperCase());
  const isProhibited = Boolean(
    (protocol?.prohibited_ingredients || []).some((ing) => decodComponents.includes(ing.trim().toUpperCase())) ||
      (protocol?.prohibited_atc_prefixes || []).some((pfx) => pfx && ord.atc_code.startsWith(pfx.toUpperCase()))
  );

  // 1A. Exclude non-ConMed orders (Protocol Investigational Product, Normal Saline flush/diluent)
  if (isProtocolIp || ord.is_non_conmed) {
    return {
      category: "EXCLUDE_NON_CONMED",
      reason_zh: isProtocolIp
        ? `符合計畫書 ${protocol?.protocol_id || "Protocol"} 之試驗研究用藥（登錄於 EX 表單，不填入 ConMed）`
        : "靜脈沖管或點滴稀釋液（依臨床試驗規範排除，不需登錄 ConMed）",
      reason_en: isProtocolIp
        ? `Matches ${protocol?.protocol_id || "Protocol"} investigational product (logged in EX domain, excluded from ConMed)`
        : "IV flush/diluent (excluded per clinical trial ConMed guidelines)",
      sources_zh: [isProtocolIp ? `Protocol 試驗藥排除 (EX)` : "沖管／稀釋液排除"],
      sources_en: [isProtocolIp ? `Protocol Study Drug (EX)` : "IV Flush Excluded"],
      indicationHint: null,
      ...noCtcae,
      is_prohibited: false,
    };
  }

  // 1B. Real eMAR / Dispense verification: exclude orders explicitly documented as 0 doses administered or CANCELLED/RETURNED
  const emarRec = (ehr?.emar_records || []).find((em) => em.order_id === ord.order_id);
  const dispRec = (ehr?.dispense_records || []).find((dp) => dp.order_id === ord.order_id);
  if (
    (emarRec && (emarRec.doses_given === 0 || /NOT_GIVEN|CANCELLED/i.test(emarRec.status))) ||
    (dispRec && /CANCELLED|ENTERED-IN-ERROR/i.test(dispRec.status))
  ) {
    return {
      category: "EXCLUDE_NON_CONMED",
      reason_zh: emarRec
        ? `交叉比對 eMAR 顯示實際給藥 0 劑（狀態：${emarRec.status}），依臨床試驗 EDC 規範未實際服藥不登錄 ConMed`
        : `藥局調劑紀錄狀態為 ${dispRec?.status}（未實際發藥），排除不登錄 ConMed`,
      reason_en: emarRec
        ? `eMAR confirms 0 doses administered (${emarRec.status}); unadministered orders are excluded from EDC ConMed`
        : `Pharmacy dispense status is ${dispRec?.status}; excluded from EDC ConMed`,
      sources_zh: [emarRec ? `eMAR 實給 0 劑 (${emarRec.status})` : `藥局取消 (${dispRec?.status})`],
      sources_en: [emarRec ? `eMAR 0 Doses (${emarRec.status})` : `Dispense Cancelled (${dispRec?.status})`],
      indicationHint: null,
      ...noCtcae,
      is_prohibited: false,
    };
  }

  // Always synchronize Diagnosis status (INDEX_DISEASE / CHRONIC_MH / NEW_AE) against current trialDay1
  const diagnoses = classifyDiagnosesByTrialDay1(ehr?.diagnoses_icd10 || [], trialDay1);
  const labs = ehr?.labs_vitals || [];
  const procedures = ehr?.procedures || [];
  const allergies = ehr?.allergies || [];
  const atc3 = ord.atc_code.slice(0, 3);
  const candidateIcdPrefixes = ATC_TO_ICD_PREFIXES[atc3] || [];
  const candidateKeywords = ATC_TO_CONDITION_KEYWORDS[atc3] || [];

  const matchesDxByConcept = (dx: DiagnosisIcd10): boolean => {
    if (candidateIcdPrefixes.some((p) => dx.icd10.startsWith(p))) return true;
    const text = `${dx.description} ${dx.description_zh}`.toLowerCase();
    return candidateKeywords.some((kw) => text.includes(kw));
  };

  const ordStartDt = parseIsoDate(ord.start_date);
  const matchedProcedure = procedures.find(
    (pr) => !Number.isNaN(ordStartDt.getTime()) && Math.abs(diffDays(ordStartDt, parseIsoDate(pr.date))) <= 1
  );
  const matchedAllergy =
    ord.atc_code.startsWith("R06") || ord.atc_code.startsWith("H02")
      ? allergies.find(
          (al) =>
            al.recorded_date >= (trialDay1 || "") &&
            !Number.isNaN(ordStartDt.getTime()) &&
            Math.abs(diffDays(ordStartDt, parseIsoDate(al.recorded_date))) <= 2
        )
      : undefined;
  const matchedLab = labs.find(
    (lv) =>
      lv.flag !== "NORMAL" &&
      lv.linked_drugs.includes(ord.cmdecod) &&
      !Number.isNaN(ordStartDt.getTime()) &&
      Math.abs(diffDays(ordStartDt, parseIsoDate(lv.date))) <= 2
  );

  // 2A. Protocol-defined Pre-medication (DO NOT swallow acute Infusion-Related Reaction rescue if same-day Allergy/AE exists!)
  const premedList = (protocol?.premed_ingredients || []).map((x) => x.toUpperCase());
  const inProtocolPremed = premedList.includes(ord.cmdecod.toUpperCase());
  const sameDayAsIp = ipDates.has(ord.start_date);
  const passesIpDateRule = protocol?.require_same_day_as_ip ? sameDayAsIp : true;
  const hasSameDayAllergyReaction = Boolean(matchedAllergy && matchedAllergy.recorded_date === ord.start_date);

  if (inProtocolPremed && passesIpDateRule && !hasSameDayAllergyReaction) {
    const pid = protocol?.protocol_id || "Protocol";
    return {
      category: "PROPHYLAXIS",
      reason_zh: sameDayAsIp
        ? `符合計畫書 ${pid} 規範之 Pre-medication 成分（${ord.cmdecod}），且與試驗用藥同日（${ord.start_date}）給藥（請確認非輸注過敏反應救援）`
        : `符合計畫書 ${pid} 規範之 Pre-medication 成分（${ord.cmdecod}）`,
      reason_en: sameDayAsIp
        ? `Matches ${pid} Protocol pre-medication list (${ord.cmdecod}) on study drug dosing date (${ord.start_date}); confirm not IRR rescue`
        : `Matches ${pid} Protocol pre-medication list (${ord.cmdecod})`,
      sources_zh: [
        sameDayAsIp
          ? `Protocol ${pid} 前處置（同日 ${ord.start_date.slice(5)}）`
          : `Protocol ${pid} 前處置清單`,
      ],
      sources_en: [
        sameDayAsIp
          ? `Protocol ${pid} Pre-med (${ord.start_date.slice(5)} IP day)`
          : `Protocol ${pid} Pre-med List`,
      ],
      indicationHint: `Protocol Pre-medication (${pid})`,
      ...noCtcae,
      is_prohibited: isProhibited,
    };
  }

  // 2B. Surgical / invasive procedure prophylaxis (ONLY when corroborated by an actual Procedure record!)
  if (ord.cmdecod === "CEFAZOLIN" && ord.is_stat && normalizeRouteGroup(ord.route) === "IV" && matchedProcedure) {
    return {
      category: "PROPHYLAXIS",
      reason_zh: `對應同日處置紀錄「${matchedProcedure.description_zh}」（${matchedProcedure.code}），屬侵入性處置前預防性抗生素`,
      reason_en: `Corroborated by same-day Procedure "${matchedProcedure.description}" (${matchedProcedure.code}) — pre-procedure prophylaxis`,
      sources_zh: [`處置紀錄：${matchedProcedure.description_zh}（${matchedProcedure.code}）`, "術前預防用藥"],
      sources_en: [`Procedure: ${matchedProcedure.description} (${matchedProcedure.code})`, "Prophylaxis"],
      indicationHint: `Procedure Prophylaxis (${matchedProcedure.description})`,
      ...noCtcae,
      is_prohibited: isProhibited,
    };
  }

  // 4. Multi-channel Condition Matching (ICD-10 prefix / SNOMED-English concepts / unmapped non-PRN fallback)
  const allowSameDayFallback = !ord.is_mapped && !ord.is_prn;

  const matchedIndexDx = diagnoses.find(
    (dx) =>
      dx.status === "INDEX_DISEASE" &&
      (matchesDxByConcept(dx) ||
        (allowSameDayFallback && Math.abs(diffDays(ordStartDt, parseIsoDate(dx.onset_date))) <= 1))
  );

  const matchedNewAeDx =
    diagnoses.find((dx) => {
      if (dx.status !== "NEW_AE") return false;
      if (!matchesDxByConcept(dx)) return false;
      const delta = diffDays(ordStartDt, parseIsoDate(dx.onset_date));
      return delta >= -2 && delta <= 14;
    }) ||
    (allowSameDayFallback
      ? diagnoses.find((dx) => {
          if (dx.status !== "NEW_AE") return false;
          return Math.abs(diffDays(ordStartDt, parseIsoDate(dx.onset_date))) <= 1;
        })
      : undefined);

  const matchedChronicMhDx =
    diagnoses.find((dx) => dx.status === "CHRONIC_MH" && matchesDxByConcept(dx)) ||
    (allowSameDayFallback
      ? diagnoses.find(
          (dx) =>
            dx.status === "CHRONIC_MH" &&
            Math.abs(diffDays(ordStartDt, parseIsoDate(dx.onset_date))) <= 1
        )
      : undefined);

  const startedBeforeDay1 = Boolean(trialDay1 && ord.start_date < trialDay1);

  // 4B. Prior Antineoplastic Therapy (strictly started < Trial Day 1 -> MH; Day 1 or Post-Day 1 L01 -> Pending PI review!)
  if (excludeIndexTherapy && (ord.atc_code.startsWith("L01") || (matchedIndexDx && ord.atc_code.startsWith("L")))) {
    if (startedBeforeDay1) {
      const dxLabelZh = matchedIndexDx
        ? `${matchedIndexDx.description_zh}（${matchedIndexDx.onset_date.slice(0, 4)} · ${matchedIndexDx.icd10}）`
        : "基礎惡性腫瘤治療 (ATC L01)";
      const dxLabelEn = matchedIndexDx
        ? `${matchedIndexDx.description} (${matchedIndexDx.onset_date.slice(0, 4)} · ${matchedIndexDx.icd10})`
        : "Index Malignancy Therapy (ATC L01)";
      return {
        category: "MH",
        reason_zh: `依計畫書規範，試驗前（< Day 1）抗癌化療藥（${ord.cmdecod}）屬既往腫瘤治療史（Prior Cancer Therapy / MH）`,
        reason_en: `Prior antineoplastic therapy (${ord.cmdecod}) initiated before Day 1 -> Prior Cancer Therapy (MH)`,
        sources_zh: [dxLabelZh, "Protocol 既往腫瘤治療"],
        sources_en: [dxLabelEn, "Protocol Prior Cancer Therapy"],
        indicationHint: matchedIndexDx ? matchedIndexDx.description : ord.default_indication,
        ...noCtcae,
        is_prohibited: isProhibited,
      };
    }
    return {
      category: "PENDING_PI_CS_NCS",
      reason_zh: `試驗起日（≥ Day 1）新開立抗癌藥物（${ord.cmdecod}，ATC L01）——須由 PI 確認屬試驗背景化療（EX/EC）、後續抗癌治療或第二原發惡性腫瘤 SAE`,
      reason_en: `On/Post-Day 1 antineoplastic therapy (${ord.cmdecod}, ATC L01) — requires PI review (Background Chemo EX/EC vs. Subsequent Therapy vs. Second Primary Malignancy SAE)`,
      sources_zh: ["試驗期抗癌藥 (ATC L01)", "待 PI 確認（非自動歸 MH）"],
      sources_en: ["On-Study Antineoplastic (L01)", "Pending PI Review"],
      indicationHint: matchedIndexDx ? matchedIndexDx.description : null,
      ...noCtcae,
      is_prohibited: isProhibited,
    };
  }

  const formatLabZh = (lv: LabVitalRecord) =>
    `${lv.item.includes("Blood Pressure") ? "血壓偏高" : lv.item.includes("Temperature") ? "發燒" : lv.item.includes("Potassium") ? "低血鉀" : "檢驗異常"} ${lv.value}（${lv.date.slice(5)}）`;
  const formatLabEn = (lv: LabVitalRecord) => `${lv.item}: ${lv.value} (${lv.date.slice(5)})`;

  // 5. Post-Day 1 PRN supportive without corroborated NEW_AE diagnosis/lab -> Suspected Grade 1 (Pending PI review)
  if (ord.is_prn && !matchedNewAeDx && !matchedLab && !startedBeforeDay1) {
    const ctcae = estimateCtcaeV5(ord, undefined, undefined, true);
    if (ctcaeMinAeGrade === 1) {
      return {
        category: "AE",
        reason_zh: `計畫書門檻設為 Grade ≥ 1：PRN 輔助用藥標記為疑似 AE 訊號（${ctcae.rationale_zh}）`,
        reason_en: `Protocol threshold Grade >= 1: PRN supportive Rx flagged as suspected AE signal (${ctcae.rationale_en})`,
        sources_zh: ["必要時給藥 (PRN)", "AI 輔助訊號 Gr.1（待 PI 確認）"],
        sources_en: ["As-Needed (PRN)", "AI Signal Gr.1 (PI Review)"],
        indicationHint: null,
        ctcae_grade: ctcae.grade,
        ctcae_term: ctcae.term,
        ctcae_rationale_zh: ctcae.rationale_zh,
        ctcae_rationale_en: ctcae.rationale_en,
        is_prohibited: isProhibited,
      };
    }
    return {
      category: "PENDING_PI_CS_NCS",
      reason_zh: `必要時（PRN）症狀輔助用藥，缺乏對應新診斷或檢驗異常——標記為待 PI 醫療裁定（是否列為 AE 及分級）`,
      reason_en: `As-needed (PRN) supportive Rx without objective dx/lab — flagged for PI medical determination (AE vs. non-AE)`,
      sources_zh: ["必要時給藥 (PRN)", "待 PI 醫療裁定"],
      sources_en: ["As-Needed (PRN)", "Pending PI Determination"],
      indicationHint: null,
      ctcae_grade: ctcae.grade,
      ctcae_term: ctcae.term,
      ctcae_rationale_zh: ctcae.rationale_zh,
      ctcae_rationale_en: ctcae.rationale_en,
      is_prohibited: isProhibited,
    };
  }

  // 6. Chronic MH corroborated by pre-baseline condition
  // CRITICAL FIX (ICH E2A): If post-Day 1 order has corroborated abnormal lab/vital (e.g. BP 168/98 mmHg -> dose escalation),
  // NEVER bury into MH! Escalate to PENDING_PI_CS_NCS as suspected Worsening MH (TEAE)!
  if (matchedChronicMhDx && (startedBeforeDay1 || (!matchedNewAeDx && ord.care_setting === "OPD"))) {
    const srcZh = [`${matchedChronicMhDx.description_zh}（${matchedChronicMhDx.onset_date.slice(0, 4)}起 · ${matchedChronicMhDx.icd10}）`];
    const srcEn = [`${matchedChronicMhDx.description} (since ${matchedChronicMhDx.onset_date.slice(0, 4)} · ${matchedChronicMhDx.icd10})`];
    if (!startedBeforeDay1 && matchedLab) {
      srcZh.push(formatLabZh(matchedLab), "疑似既有病史惡化 · 待 PI 裁定 TEAE");
      srcEn.push(formatLabEn(matchedLab), "Suspected Worsening MH · Pending PI TEAE Review");
      const c = estimateCtcaeV5(ord, matchedChronicMhDx, matchedLab, false);
      return {
        category: "PENDING_PI_CS_NCS",
        reason_zh: `既有病史「${matchedChronicMhDx.description_zh}」於試驗日後出現客觀數值惡化（${matchedLab.value}）——依 ICH E2A 須由 PI 裁定是否屬既有病史惡化之不良事件（Worsening MH / TEAE）`,
        reason_en: `Baseline "${matchedChronicMhDx.description}" showed post-Day 1 deterioration (${matchedLab.value}) — requires PI determination for Worsening MH (TEAE) per ICH E2A`,
        sources_zh: srcZh,
        sources_en: srcEn,
        // Keep CMINDC clinically clean (never embed "(Pending PI)" workflow status inside SDTM CMINDC!)
        indicationHint: `Worsening ${matchedChronicMhDx.description}`,
        ctcae_grade: c.grade,
        ctcae_term: c.term,
        ctcae_rationale_zh: `疑似既有病史惡化（${c.rationale_zh}）；請 PI 裁定是否通報 TEAE`,
        ctcae_rationale_en: `Suspected worsening baseline condition (${c.rationale_en}); PI to determine TEAE reporting`,
        is_prohibited: isProhibited,
      };
    }
    return {
      category: "MH",
      reason_zh: `對應既往病史「${matchedChronicMhDx.description_zh}」（${matchedChronicMhDx.onset_date.slice(0, 4)} 年起 · ${matchedChronicMhDx.icd10}）`,
      reason_en: `Matches baseline history "${matchedChronicMhDx.description}" (onset ${matchedChronicMhDx.onset_date.slice(0, 4)} · ${matchedChronicMhDx.icd10})`,
      sources_zh: srcZh,
      sources_en: srcEn,
      indicationHint: matchedChronicMhDx.description,
      ...noCtcae,
      is_prohibited: isProhibited,
    };
  }

  // 7. Post-Day 1 Suspected AE corroborated by NEW_AE Diagnosis OR Abnormal Lab/Vital OR New Allergy Report
  if (matchedNewAeDx || matchedLab || matchedAllergy) {
    const ctcae = estimateCtcaeV5(ord, matchedNewAeDx, matchedLab, false);
    const srcZh: string[] = [];
    const srcEn: string[] = [];
    if (matchedNewAeDx) {
      srcZh.push(`${matchedNewAeDx.description_zh}（${matchedNewAeDx.onset_date.slice(5)}新發 · ${matchedNewAeDx.icd10}）`);
      srcEn.push(`${matchedNewAeDx.description} (${matchedNewAeDx.onset_date.slice(5)} · ${matchedNewAeDx.icd10})`);
    }
    if (matchedAllergy) {
      srcZh.push(`過敏通報：${matchedAllergy.reaction_zh}（${matchedAllergy.recorded_date.slice(5)}）`);
      srcEn.push(`AllergyIntolerance: ${matchedAllergy.reaction} (${matchedAllergy.recorded_date.slice(5)})`);
    }
    if (matchedLab) {
      srcZh.push(formatLabZh(matchedLab));
      srcEn.push(formatLabEn(matchedLab));
    }
    srcZh.push(`AI 參考分級 Gr.${ctcae.grade}（待 PI 確認）`);
    srcEn.push(`AI Ref Gr.${ctcae.grade} (PI Confirm)`);

    const reasonZh = matchedNewAeDx
      ? `對應試驗期新發診斷「${matchedNewAeDx.description_zh}」（${matchedNewAeDx.icd10}）${matchedAllergy ? `與過敏通報（${matchedAllergy.reaction_zh}）` : ""}${matchedLab ? `且客觀數值異常（${matchedLab.value}）` : ""}，AI 標記為疑似 AE（參考 Gr.${ctcae.grade}，最終判定須由 PI 確認）`
      : matchedAllergy
      ? `對應試驗期間新通報藥物過敏反應（${matchedAllergy.reaction_zh}），AI 標記為疑似 AE（參考 Gr.${ctcae.grade}，須由 PI 確認）`
      : `對應試驗期間客觀異常（${matchedLab!.item} ${matchedLab!.value}），AI 標記為疑似 AE（參考 Gr.${ctcae.grade}，須由 PI 確認）`;
    const reasonEn = matchedNewAeDx
      ? `Corroborated by post-Day 1 diagnosis "${matchedNewAeDx.description}" (${matchedNewAeDx.icd10})${matchedAllergy ? ` + AllergyIntolerance` : ""}${matchedLab ? ` + ${matchedLab.value}` : ""} -> Suspected AE signal (AI ref Gr.${ctcae.grade}; PI confirmation required)`
      : matchedAllergy
      ? `Corroborated by newly recorded AllergyIntolerance (${matchedAllergy.reaction}) -> Suspected AE signal (AI ref Gr.${ctcae.grade}; PI confirmation required)`
      : `Corroborated by abnormal ${matchedLab!.item} (${matchedLab!.value}) -> Suspected AE signal (AI ref Gr.${ctcae.grade}; PI confirmation required)`;
    return {
      category: "AE",
      reason_zh: reasonZh,
      reason_en: reasonEn,
      sources_zh: srcZh,
      sources_en: srcEn,
      indicationHint: matchedNewAeDx
        ? matchedNewAeDx.description
        : matchedAllergy
        ? matchedAllergy.reaction
        : matchedLab
        ? ctcae.term || matchedLab.item
        : null,
      ctcae_grade: ctcae.grade,
      ctcae_term: ctcae.term,
      ctcae_rationale_zh: ctcae.rationale_zh,
      ctcae_rationale_en: ctcae.rationale_en,
      is_prohibited: isProhibited,
    };
  }

  // 8. Fallback: started prior to Day 1 -> MH; started on/after Day 1 without objective dx/lab -> Pending PI
  if (startedBeforeDay1 || matchedChronicMhDx || matchedIndexDx) {
    const refDx = matchedChronicMhDx || matchedIndexDx;
    return {
      category: "MH",
      reason_zh: refDx
        ? `對應既有病史「${refDx.description_zh}」（${refDx.icd10}）`
        : `起藥日（${ord.start_date}）早於試驗起始日（${trialDay1}），歸類為既往病史用藥`,
      reason_en: refDx
        ? `Matches baseline history "${refDx.description}" (${refDx.icd10})`
        : `Initiated (${ord.start_date}) prior to Trial Day 1 (${trialDay1}); baseline MH`,
      sources_zh: refDx
        ? [`${refDx.description_zh}（${refDx.icd10}）`]
        : ["早於試驗起始日 (Day 1 前)"],
      sources_en: refDx
        ? [`${refDx.description} (${refDx.icd10})`]
        : ["Prior to Trial Day 1"],
      indicationHint: refDx ? refDx.description : null,
      ...noCtcae,
      is_prohibited: isProhibited,
    };
  }

  const ctcaeUncorr = estimateCtcaeV5(ord, undefined, undefined, true);
  if (ctcaeMinAeGrade === 1) {
    return {
      category: "AE",
      reason_zh: `計畫書門檻設為 Grade ≥ 1：試驗日後新增用藥標記為疑似 AE 訊號（${ord.start_date}，須由 PI 確認）`,
      reason_en: `Protocol threshold Grade >= 1: post-Day 1 order flagged as suspected AE signal (${ord.start_date}; PI confirmation required)`,
      sources_zh: ["晚於 Day 1", "AI 參考 Gr.1（待 PI 確認）"],
      sources_en: ["Post Day 1", "AI Ref Gr.1 (PI Confirm)"],
      indicationHint: null,
      ctcae_grade: ctcaeUncorr.grade,
      ctcae_term: ctcaeUncorr.term,
      ctcae_rationale_zh: ctcaeUncorr.rationale_zh,
      ctcae_rationale_en: ctcaeUncorr.rationale_en,
      is_prohibited: isProhibited,
    };
  }

  return {
    category: "PENDING_PI_CS_NCS",
    reason_zh: `起藥日（${ord.start_date}）晚於試驗起始日，但尚未對應到明確新發診斷或異常檢驗——須由 PI 醫療裁定是否列為 AE`,
    reason_en: `Started (${ord.start_date}) on/after Trial Day 1 without corroborated new diagnosis/lab — requires PI medical determination`,
    sources_zh: ["晚於 Day 1（缺客觀異常）", "待 PI 醫療裁定"],
    sources_en: ["Post Day 1 (No Objective Flag)", "Pending PI Determination"],
    indicationHint: null,
    ctcae_grade: ctcaeUncorr.grade,
    ctcae_term: ctcaeUncorr.term,
    ctcae_rationale_zh: ctcaeUncorr.rationale_zh,
    ctcae_rationale_en: ctcaeUncorr.rationale_en,
    is_prohibited: isProhibited,
  };
}

export function reconcileOrdersTS(
  rawOrders: RawOrderInput[],
  trialDay1?: string,
  carryoverMode: "carryover" | "split" = "carryover",
  ehr?: MultiSourceEhrContext
): ReconciliationResult {
  const hintByOrderId = new Map<string, string | null>();
  const protocol = ehr?.protocol_config;

  // Pre-scan Study Drug (IP) administration dates so Protocol Pre-medication can enforce same-day verification
  const ipDates = new Set<string>();
  for (const o of rawOrders) {
    const std = standardizeDrug(o.drug_name_raw, o.route || "");
    const rawLower = (o.drug_name_raw || "").toLowerCase();
    const isIp =
      std.atc_code === "STUDY-IP" ||
      (!std.is_mapped &&
        Boolean(
          protocol?.study_drug_keywords?.some(
            (kw) => kw.trim().length > 0 && rawLower.includes(kw.trim().toLowerCase())
          )
        ));
    if (isIp && o.start_date) {
      const dStr = formatIsoDate(parsePartialOrFullDate(o.start_date).anchorDt);
      if (dStr) ipDates.add(dStr);
    }
  }

  const allTriaged: NormalizedOrder[] = rawOrders
    .filter((o) => !Number.isNaN(parsePartialOrFullDate(o.start_date).anchorDt.getTime()))
    .map((o, idx) => {
    const std = standardizeDrug(o.drug_name_raw, o.route || "");
    const { value: doseVal, unit: doseUnit, origValue, origUnit, isRangeOrCombo } = parseDose(o.dose);
    const rawFreq = o.frequency !== undefined && o.frequency !== null ? String(o.frequency) : "QD";
    const freqInfo = parseFrequency(rawFreq);
    const dateInfo = parsePartialOrFullDate(o.start_date);
    const startDt = dateInfo.anchorDt;
    const rawDaysNum = Number(o.days_supply);
    let daysSupply =
      Number.isFinite(rawDaysNum) && rawDaysNum > 0 ? Math.max(Math.round(rawDaysNum), 1) : 1;
    let endDt = addDays(startDt, daysSupply - 1);
    if (freqInfo.is_stat) {
      daysSupply = 1;
      endDt = startDt;
    }

    const base = {
      order_id: o.order_id || `ORD-${String(idx + 1).padStart(3, "0")}`,
      cmtrt: std.cmtrt,
      cmdecod: std.cmdecod,
      atc_code: std.atc_code,
      atc_class: std.atc_class,
      atc_class_zh: std.atc_class_zh,
      matched_alias: std.matched_alias,
      default_indication: std.default_indication,
      is_mapped: std.is_mapped,
      is_non_conmed: std.is_non_conmed,
      dose_raw: (o.dose || "").trim(),
      dose_value: doseVal,
      dose_unit: doseUnit,
      orig_dose_value: origValue,
      orig_dose_unit: origUnit,
      is_range_or_combo: isRangeOrCombo,
      daily_dose:
        doseVal !== null && freqInfo.daily_multiplier !== null
          ? Number((doseVal * freqInfo.daily_multiplier).toFixed(4))
          : null,
      frequency_raw: rawFreq.trim(),
      freq_code: freqInfo.base_code,
      is_prn: freqInfo.is_prn,
      is_stat: freqInfo.is_stat,
      // Preserve empty route as "" (100% parity with Python; NEVER silently guess "PO"!)
      route: (o.route || "").trim().toUpperCase(),
      care_setting: (o.care_setting || "OPD").trim().toUpperCase(),
      prescriber_dept: (o.prescriber_dept || "").trim(),
      start_date: formatIsoDate(startDt),
      start_date_partial: dateInfo.isPartial ? dateInfo.isoDisplay : undefined,
      end_date: formatIsoDate(endDt),
      days_supply: daysSupply,
    };

    const tri = triageOrder(base, trialDay1, ehr, ipDates);
    hintByOrderId.set(base.order_id, tri.indicationHint);

    return {
      ...base,
      is_non_conmed: tri.category === "EXCLUDE_NON_CONMED",
      triage_category: tri.category,
      triage_reason_zh: tri.reason_zh,
      triage_reason_en: tri.reason_en,
      triage_sources: tri.sources_zh,
      triage_sources_en: tri.sources_en,
      ctcae_grade: tri.ctcae_grade,
      ctcae_term: tri.ctcae_term,
      ctcae_rationale_zh: tri.ctcae_rationale_zh,
      ctcae_rationale_en: tri.ctcae_rationale_en,
      is_prohibited: tri.is_prohibited,
    };
  });

  const triageCounts: Record<EdcTriageCategory, number> = {
    EXCLUDE_NON_CONMED: 0,
    MH: 0,
    AE: 0,
    PROPHYLAXIS: 0,
    PENDING_PI_CS_NCS: 0,
  };
  for (const o of allTriaged) {
    triageCounts[o.triage_category]++;
  }

  const excludedOrders = allTriaged.filter((o) => o.triage_category === "EXCLUDE_NON_CONMED");
  const normalized = allTriaged.filter((o) => o.triage_category !== "EXCLUDE_NON_CONMED");

  const adtList = ehr?.adt_transfers || [];
  // Detect structured SAE Hospitalization triggers decoupled from CTCAE severity grade (ICH E2A)
  // P0 FIX: Strictly require valid ISO YYYY-MM-DD date so undated FHIR 'N/A' NEVER triggers fake SAE!
  const saeHospitalizationEvents: Array<{ date: string; end_date?: string; care_unit: string; reason_zh: string; reason_en: string }> = [];
  for (const ev of adtList) {
    const evDate = (ev.in_time || "").slice(0, 10);
    const evOutDate = (ev.out_time || "").slice(0, 10);
    if (
      (ev.event_type === "INPATIENT_ADMIT" || ev.event_type === "ICU_ADMIT") &&
      /^\d{4}-\d{2}-\d{2}$/.test(evDate) &&
      (!trialDay1 || evDate >= trialDay1)
    ) {
      saeHospitalizationEvents.push({
        date: evDate,
        end_date: /^\d{4}-\d{2}-\d{2}$/.test(evOutDate) ? evOutDate : undefined,
        care_unit: ev.care_unit,
        reason_zh: `試驗期間住院事件（${evDate} 收治 ${ev.care_unit}）：依 ICH E2A，住院本身即符合 SAE 嚴重性標準（與 CTCAE 嚴重度分級獨立），須於 PI 獲知起 24 小時內評估 SAE 通報。`,
        reason_en: `Post-Day 1 Hospitalization (${evDate}, ${ev.care_unit}): inpatient admission independently meets ICH E2A SAE seriousness criteria (distinct from CTCAE severity); evaluate 24h SAE reporting from PI awareness.`,
      });
    }
  }

  const emarMap = new Map<string, EmarRecord>();
  for (const em of ehr?.emar_records || []) {
    emarMap.set(em.order_id, em);
  }
  const dispenseMap = new Map<string, DispenseRecord>();
  for (const dp of ehr?.dispense_records || []) {
    dispenseMap.set(dp.order_id, dp);
  }
  const labsList = ehr?.labs_vitals || [];

  const groups = new Map<string, NormalizedOrder[]>();
  for (const item of normalized) {
    const arr = groups.get(item.cmdecod) || [];
    arr.push(item);
    groups.set(item.cmdecod, arr);
  }

  const anomalies: ReconciliationAnomaly[] = [];
  const edcProposals: ProposedEdcRow[] = [];
  let anomalyCounter = 1;

  for (const items of groups.values()) {
    items.sort((a, b) => {
      if (a.start_date !== b.start_date) return a.start_date.localeCompare(b.start_date);
      const pa = SETTING_PRIORITY[a.care_setting] ?? 9;
      const pb = SETTING_PRIORITY[b.care_setting] ?? 9;
      if (pa !== pb) return pa - pb;
      return a.order_id.localeCompare(b.order_id);
    });

    interface Segment {
      cmtrt_list: string[];
      source_orders: NormalizedOrder[];
      cmdecod: string;
      atc_code: string;
      atc_class: string;
      default_indication: string;
      triage_category: Exclude<EdcTriageCategory, "EXCLUDE_NON_CONMED">;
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

    const activeSegments: Segment[] = [];

    for (const curr of items) {
      const currStartDt = parseIsoDate(curr.start_date);
      const currEndDt = parseIsoDate(curr.end_date);
      const currCat = curr.triage_category as Exclude<EdcTriageCategory, "EXCLUDE_NON_CONMED">;

      // Prevent PRN/STAT shadowing: for scheduled orders, prefer matching an overlapping scheduled segment first
      let overlappingSeg: Segment | null = null;
      if (!(curr.is_prn || curr.is_stat)) {
        for (let i = activeSegments.length - 1; i >= 0; i--) {
          if (
            !(activeSegments[i].is_prn || activeSegments[i].is_stat) &&
            activeSegments[i].effective_end_dt.getTime() >= currStartDt.getTime()
          ) {
            overlappingSeg = activeSegments[i];
            break;
          }
        }
      }
      if (!overlappingSeg) {
        for (let i = activeSegments.length - 1; i >= 0; i--) {
          if (activeSegments[i].effective_end_dt.getTime() >= currStartDt.getTime()) {
            overlappingSeg = activeSegments[i];
            break;
          }
        }
      }

      if (!overlappingSeg) {
        // Merge consecutive 0-day-gap on-time outpatient refills (same regimen, OPD -> OPD) into 1 continuous EDC row
        if (carryoverMode === "carryover" && !(curr.is_prn || curr.is_stat) && curr.care_setting === "OPD") {
          let contiguousSeg: Segment | null = null;
          for (let i = activeSegments.length - 1; i >= 0; i--) {
            const seg = activeSegments[i];
            const prevOrd = seg.source_orders[seg.source_orders.length - 1];
            if (
              !(seg.is_prn || seg.is_stat) &&
              prevOrd.care_setting === "OPD" &&
              diffDays(currStartDt, seg.effective_end_dt) === 1 &&
              !isRegimenDifferent(prevOrd, curr)
            ) {
              contiguousSeg = seg;
              break;
            }
          }
          if (contiguousSeg) {
            contiguousSeg.effective_end_dt = currEndDt;
            if (currEndDt.getTime() > contiguousSeg.nominal_end_dt.getTime()) {
              contiguousSeg.nominal_end_dt = currEndDt;
            }
            contiguousSeg.total_days_supply += curr.days_supply;
            contiguousSeg.source_orders.push(curr);
            if (!contiguousSeg.cmtrt_list.includes(curr.cmtrt)) {
              contiguousSeg.cmtrt_list.push(curr.cmtrt);
            }
            contiguousSeg.reconciliation_note = "Merged consecutive on-time outpatient refill (0-day gap).";
            contiguousSeg.reconciliation_note_zh = "已合併準時連續門診續領（無重疊、0 天間隔）。";
            continue;
          }
        }

        activeSegments.push({
          cmtrt_list: [curr.cmtrt],
          source_orders: [curr],
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          atc_class: curr.atc_class,
          default_indication: curr.default_indication,
          triage_category: currCat,
          triage_sources: new Set(curr.triage_sources),
          triage_sources_en: new Set(curr.triage_sources_en),
          structured_indication_hint: hintByOrderId.get(curr.order_id) || null,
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
          reconciliation_note: "No temporal overlap detected.",
          reconciliation_note_zh: "無給藥時序重疊。",
          anomaly_ids: [],
        });
        continue;
      }

      const prevOrder = overlappingSeg.source_orders[overlappingSeg.source_orders.length - 1];
      const prevStartDt = parseIsoDate(prevOrder.start_date);
      const segEndStr = formatIsoDate(overlappingSeg.effective_end_dt);
      const dayGap = diffDays(currStartDt, prevStartDt);

      let overlapDays = diffDays(overlappingSeg.effective_end_dt, currStartDt) + 1;
      if (curr.start_date === prevOrder.start_date) {
        overlapDays = Math.min(
          diffDays(overlappingSeg.effective_end_dt, overlappingSeg.start_dt) + 1,
          curr.days_supply
        );
      } else if (currEndDt.getTime() < overlappingSeg.effective_end_dt.getTime()) {
        overlapDays = Math.min(overlapDays, curr.days_supply);
      }
      const overlapStartStr = curr.start_date;
      const overlapEndDt =
        currEndDt.getTime() < overlappingSeg.effective_end_dt.getTime()
          ? currEndDt
          : overlappingSeg.effective_end_dt;
      const overlapEndStr = formatIsoDate(overlapEndDt);
      const crossBrand = prevOrder.cmtrt.toLowerCase() !== curr.cmtrt.toLowerCase();

      const unit1 = prevOrder.prescriber_dept || prevOrder.care_setting;
      const unit2 = curr.prescriber_dept || curr.care_setting;
      const orderSpans: ReconciliationAnomaly["order_spans"] = [
        {
          order_id: prevOrder.order_id,
          unit: unit1,
          cmtrt: prevOrder.cmtrt,
          regimen: `${prevOrder.dose_raw} ${prevOrder.frequency_raw} ${prevOrder.route}`,
          start_date: prevOrder.start_date,
          end_date: prevOrder.end_date,
          days: prevOrder.days_supply,
        },
        {
          order_id: curr.order_id,
          unit: unit2,
          cmtrt: curr.cmtrt,
          regimen: `${curr.dose_raw} ${curr.frequency_raw} ${curr.route}`,
          start_date: curr.start_date,
          end_date: curr.end_date,
          days: curr.days_supply,
        },
      ];

      const termProofZh = crossBrand
        ? `${prevOrder.order_id}「${prevOrder.cmtrt}」與 ${curr.order_id}「${curr.cmtrt}」透過 WHO ATC 映射至同一成分 ${curr.cmdecod}（${curr.atc_code}）。`
        : `${prevOrder.order_id} 與 ${curr.order_id} 皆為「${curr.cmtrt}」（${curr.cmdecod}，WHO ATC: ${curr.atc_code}）。`;
      const termProofEn = crossBrand
        ? `${prevOrder.order_id} ("${prevOrder.cmtrt}") and ${curr.order_id} ("${curr.cmtrt}") map via WHO ATC to ${curr.cmdecod} (${curr.atc_code}).`
        : `${prevOrder.order_id} and ${curr.order_id} both prescribe "${curr.cmtrt}" (${curr.cmdecod}, WHO ATC: ${curr.atc_code}).`;

      const baseMathZh = `${prevOrder.order_id} [${prevOrder.start_date} ~ ${segEndStr}] ∩ ${curr.order_id} [${curr.start_date} ~ ${curr.end_date}] → 重疊 ${overlapStartStr} ~ ${overlapEndStr}（${overlapDays} 天）`;
      const baseMathEn = `${prevOrder.order_id} [${prevOrder.start_date} ~ ${segEndStr}] ∩ ${curr.order_id} [${curr.start_date} ~ ${curr.end_date}] → overlap ${overlapStartStr} ~ ${overlapEndStr} (${overlapDays}d)`;

      // Build authentic Multi-Source Citations (ADT / eMAR / Labs / ICD-10 — ZERO note leakage)
      const citations: MultiSourceCitation[] = [
        {
          source: "CPOE",
          text_zh: `${prevOrder.order_id}（${unit1}，${prevOrder.start_date} ~ ${prevOrder.end_date}，共 ${prevOrder.days_supply} 天）與 ${curr.order_id}（${unit2}，${curr.start_date} ~ ${curr.end_date}，共 ${curr.days_supply} 天）區間重疊 ${overlapDays} 天。`,
          text_en: `${prevOrder.order_id} (${unit1}, ${prevOrder.start_date} ~ ${prevOrder.end_date}, ${prevOrder.days_supply}d) overlaps ${curr.order_id} (${unit2}, ${curr.start_date} ~ ${curr.end_date}, ${curr.days_supply}d) by ${overlapDays}d.`,
        },
      ];

      const prevEmar = emarMap.get(prevOrder.order_id);
      const currEmar = emarMap.get(curr.order_id);
      if (prevEmar) {
        citations.push({
          source: "eMAR",
          text_zh: `${prevOrder.order_id} 實際給藥 ${prevEmar.doses_given} 劑（最後給藥 ${prevEmar.last_admin}，狀態：${prevEmar.status}）— ${prevEmar.note_zh}`,
          text_en: `${prevOrder.order_id} administered ${prevEmar.doses_given} dose(s), last given ${prevEmar.last_admin} (${prevEmar.status}).`,
        });
      }
      if (currEmar) {
        citations.push({
          source: "eMAR",
          text_zh: `${curr.order_id} 實際給藥 ${currEmar.doses_given} 劑（${currEmar.first_admin} ~ ${currEmar.last_admin}）— ${currEmar.note_zh}`,
          text_en: `${curr.order_id} administered ${currEmar.doses_given} dose(s) (${currEmar.first_admin} ~ ${currEmar.last_admin}).`,
        });
      }

      const prevDisp = dispenseMap.get(prevOrder.order_id);
      const currDisp = dispenseMap.get(curr.order_id);
      if (prevDisp) {
        citations.push({
          source: "Dispense",
          text_zh: `${prevDisp.pharmacy_unit}（${prevDisp.dispense_date}）：${prevOrder.order_id} 調劑狀態 ${prevDisp.status}（實發 ${prevDisp.quantity_days} 天量）— ${prevDisp.note_zh}`,
          text_en: `${prevDisp.pharmacy_unit} (${prevDisp.dispense_date}): ${prevOrder.order_id} ${prevDisp.status} (${prevDisp.quantity_days}d dispensed).`,
        });
      }
      if (currDisp) {
        citations.push({
          source: "Dispense",
          text_zh: `${currDisp.pharmacy_unit}（${currDisp.dispense_date}）：${curr.order_id} 調劑狀態 ${currDisp.status}（實發 ${currDisp.quantity_days} 天量）— ${currDisp.note_zh}`,
          text_en: `${currDisp.pharmacy_unit} (${currDisp.dispense_date}): ${curr.order_id} ${currDisp.status} (${currDisp.quantity_days}d dispensed).`,
        });
      }

      // Match ADT transfer by receiving care_unit FIRST so multi-transfer days (e.g., ER->5A->8B) cite the exact receiving ward!
      const transferCandidates = adtList.filter(
        (ev) =>
          (ev.event_type === "BED_TRANSFER" || ev.event_type === "INPATIENT_ADMIT" || ev.event_type === "ICU_ADMIT") &&
          ev.in_time.slice(0, 10) === curr.start_date
      );
      const matchingTransfer =
        transferCandidates.find(
          (ev) =>
            curr.prescriber_dept &&
            (ev.care_unit.toLowerCase().includes(curr.prescriber_dept.toLowerCase()) ||
              curr.prescriber_dept.toLowerCase().includes(ev.care_unit.toLowerCase()))
        ) || transferCandidates[0];

      // Allow same-day OR D-1 pre-ordered discharge take-home Rx (common Taiwan hospital workflow!)
      const matchingDischarge = adtList.find((ev) => {
        if (ev.event_type !== "DISCHARGE") return false;
        const dDt = parseIsoDate(ev.in_time.slice(0, 10));
        if (Number.isNaN(dDt.getTime())) return false;
        const delta = diffDays(dDt, currStartDt);
        return delta === 0 || delta === 1;
      });
      const matchingLab = labsList.find(
        (lv) =>
          lv.flag !== "NORMAL" &&
          lv.linked_drugs.includes(curr.cmdecod) &&
          Math.abs(diffDays(currStartDt, parseIsoDate(lv.date))) <= 2
      );

      const hasPrnStat = prevOrder.is_stat || prevOrder.is_prn || curr.is_stat || curr.is_prn;
      const isDischargeRx =
        (prevOrder.care_setting === "WARD" || prevOrder.care_setting === "ICU") &&
        curr.care_setting === "OPD" &&
        (unit2.toLowerCase().includes("discharge") || Boolean(matchingDischarge));
      const isTransfer = isCareTransitionOrTransfer(prevOrder, curr, dayGap);
      const isTitration = isRegimenDifferent(prevOrder, curr);

      // Rule 1: PRN / STAT Contextual Exception
      if (hasPrnStat) {
        const aid = `ANM-${String(anomalyCounter++).padStart(3, "0")}`;
        anomalies.push({
          anomaly_id: aid,
          type: "PRN_STAT_CONTEXTUAL",
          severity: "info",
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          order_ids: [prevOrder.order_id, curr.order_id],
          cmtrt_pair: [prevOrder.cmtrt, curr.cmtrt],
          unit_pair: [unit1, unit2],
          order_spans: orderSpans,
          cross_brand_caught: crossBrand,
          overlap_days: overlapDays,
          leftover_days: 0,
          mpr: null,
          carryover_end_date: null,
          overlap_start_date: overlapStartStr,
          overlap_end_date: overlapEndStr,
          summary_en: `Overlap (${overlapDays}d) involves STAT single-dose or PRN rescue order (${prevOrder.frequency_raw} vs. ${curr.frequency_raw}).`,
          summary_zh: `重疊區間（${overlapDays} 天）包含 STAT 單次急用或 PRN 備用醫囑（${prevOrder.frequency_raw} 與 ${curr.frequency_raw}），不納入慢箋重疊藥量順延。`,
          recommended_action_en: "Log STAT/PRN order separately from standing regimen in EDC.",
          recommended_action_zh: "將 STAT／PRN 給藥與常規處方分筆登錄 EDC。",
          decision_trace: {
            terminology_proof_zh: termProofZh,
            terminology_proof_en: termProofEn,
            calendar_math_proof_zh: baseMathZh,
            calendar_math_proof_en: baseMathEn,
            multi_source_citations: citations,
            rule_checks: [
              {
                label_zh: "規則 1：是否包含 STAT 單次或 PRN 頻次",
                label_en: "Rule 1: STAT or PRN frequency",
                passed: true,
                detail_zh: `命中（${prevOrder.frequency_raw} / ${curr.frequency_raw}）→ STAT/PRN 例外`,
                detail_en: `Triggered (${prevOrder.frequency_raw} / ${curr.frequency_raw}) → STAT/PRN Exception`,
              },
            ],
          },
        });
        activeSegments.push({
          cmtrt_list: [curr.cmtrt],
          source_orders: [curr],
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          atc_class: curr.atc_class,
          default_indication: curr.default_indication,
          triage_category: currCat,
          triage_sources: new Set(curr.triage_sources),
          triage_sources_en: new Set(curr.triage_sources_en),
          structured_indication_hint: hintByOrderId.get(curr.order_id) || null,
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
          reconciliation_note: "Retained separately as STAT/PRN order.",
          reconciliation_note_zh: "依 STAT/PRN 例外分筆登錄。",
          anomaly_ids: [aid],
        });
        continue;
      }

      // Rule 1.5: Discharge Take-Home Transition Overlap (dynamically verifies ADT DISCHARGE — never fabricates!)
      if (isDischargeRx) {
        if (matchingDischarge) {
          citations.push({
            source: "ADT",
            text_zh: `出院動態（${matchingDischarge.event_id}）：病人於 ${matchingDischarge.in_time} 自 ${matchingDischarge.care_unit} 辦理出院，住院醫囑終止並銜接出院帶藥。`,
            text_en: `ADT Discharge (${matchingDischarge.event_id}): discharged from ${matchingDischarge.care_unit} at ${matchingDischarge.in_time}; inpatient order ends upon discharge.`,
          });
        }
        const aid = `ANM-${String(anomalyCounter++).padStart(3, "0")}`;
        const splitForTitration = isTitration;
        let truncEnd = splitForTitration ? addDays(currStartDt, -1) : currEndDt;
        if (splitForTitration && truncEnd.getTime() < overlappingSeg.start_dt.getTime()) {
          truncEnd = overlappingSeg.start_dt;
        }
        const hasAdtDischarge = Boolean(matchingDischarge);

        anomalies.push({
          anomaly_id: aid,
          type: "DISCHARGE_TRANSITION",
          severity: "medium",
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          order_ids: [prevOrder.order_id, curr.order_id],
          cmtrt_pair: [prevOrder.cmtrt, curr.cmtrt],
          unit_pair: [unit1, unit2],
          order_spans: orderSpans,
          cross_brand_caught: crossBrand,
          overlap_days: overlapDays,
          leftover_days: 0,
          mpr: null,
          carryover_end_date: null,
          overlap_start_date: overlapStartStr,
          overlap_end_date: overlapEndStr,
          summary_en: `Inpatient-to-discharge transition (${overlapDays}d nominal overlap on ${curr.start_date}): ${hasAdtDischarge ? `ADT discharge record verified (${matchingDischarge!.in_time})` : "inferred from discharge department label (no ADT discharge record attached; manual check required)"}${splitForTitration ? ` with discharge dose adjustment (${prevOrder.dose_raw} ${prevOrder.frequency_raw} -> ${curr.dose_raw} ${curr.frequency_raw})` : ""}.`,
          summary_zh: `出院帶藥銜接重疊（${overlapDays} 天）：${hasAdtDischarge ? `已比對 ADT 出院時間（${matchingDischarge!.in_time}）` : "依開立單位為出院帶藥推判（無 ADT 出院紀錄佐證，請人工確認實際出院時間）"}${splitForTitration ? `，且出院帶藥調整為維持劑量（${prevOrder.dose_raw} ${prevOrder.frequency_raw} → ${curr.dose_raw} ${curr.frequency_raw}）` : "，住院剩餘天數不順延"}。`,
          recommended_action_en: splitForTitration
            ? `Stop inpatient dose on ${formatIsoDate(truncEnd)} and log adjusted discharge regimen through ${curr.end_date}.`
            : `Bridge inpatient course and discharge take-home Rx into a single continuous EDC record through ${curr.end_date}.`,
          recommended_action_zh: splitForTitration
            ? `住院端結束日截斷至 ${formatIsoDate(truncEnd)}，自出院日 ${curr.start_date} 起另開維持劑量 EDC 紀錄至 ${curr.end_date}。`
            : `以出院日銜接住院給藥與出院帶藥，合併為單一連續 EDC 紀錄至 ${curr.end_date}（不重複累計出院當日）。`,
          decision_trace: {
            terminology_proof_zh: termProofZh,
            terminology_proof_en: termProofEn,
            calendar_math_proof_zh: baseMathZh,
            calendar_math_proof_en: baseMathEn,
            multi_source_citations: citations,
            rule_checks: [
              {
                label_zh: "ADT 出院時間交叉比對",
                label_en: "ADT Discharge timestamp verification",
                passed: hasAdtDischarge,
                detail_zh: hasAdtDischarge
                  ? `VERIFIED：ADT 出院紀錄（${matchingDischarge!.in_time}）與出院帶藥日吻合`
                  : "NOT_AVAILABLE：未附帶 ADT 出院紀錄，僅依門診／出院單位名稱推判（須人工確認）",
                detail_en: hasAdtDischarge
                  ? `VERIFIED: ADT discharge (${matchingDischarge!.in_time}) matches discharge Rx date`
                  : "NOT_AVAILABLE: No ADT discharge record present; inferred from unit label (verify manually)",
              },
              {
                label_zh: "出院劑量／途徑是否變更",
                label_en: "Discharge regimen adjustment check",
                passed: splitForTitration,
                detail_zh: splitForTitration
                  ? `劑量或途徑變更（${prevOrder.dose_raw} ${prevOrder.frequency_raw} → ${curr.dose_raw} ${curr.frequency_raw}）→ 分段登錄`
                  : "劑量一致 → 合併為連續療程",
                detail_en: splitForTitration ? "Regimen adjusted -> Split EDC rows" : "Same regimen -> Continuous merge",
              },
            ],
          },
        });

        if (splitForTitration) {
          overlappingSeg.effective_end_dt = truncEnd;
          overlappingSeg.nominal_end_dt = truncEnd;
          overlappingSeg.leftover_days_accumulated = 0;
          overlappingSeg.anomaly_ids.push(aid);
          overlappingSeg.reconciliation_note_zh = `出院調整劑量，住院段截斷至 ${formatIsoDate(truncEnd)}。`;
          activeSegments.push({
            cmtrt_list: [curr.cmtrt],
            source_orders: [curr],
            cmdecod: curr.cmdecod,
            atc_code: curr.atc_code,
            atc_class: curr.atc_class,
            default_indication: curr.default_indication,
            triage_category: overlappingSeg.triage_category,
            triage_sources: new Set([
              ...overlappingSeg.triage_sources,
              ...(hasAdtDischarge ? ["出院動態 (ADT)"] : []),
            ]),
            triage_sources_en: new Set([
              ...overlappingSeg.triage_sources_en,
              ...(hasAdtDischarge ? ["ADT Discharge"] : []),
            ]),
            structured_indication_hint: overlappingSeg.structured_indication_hint,
            dose_raw: curr.dose_raw,
            dose_value: curr.dose_value,
            dose_unit: curr.dose_unit,
            frequency_raw: curr.frequency_raw,
            route: curr.route,
            is_prn: false,
            is_stat: false,
            start_dt: currStartDt,
            effective_end_dt: currEndDt,
            nominal_end_dt: currEndDt,
            total_days_supply: curr.days_supply,
            leftover_days_accumulated: 0,
            reconciliation_note: `Discharge maintenance regimen through ${curr.end_date}.`,
            reconciliation_note_zh: `出院帶藥維持劑量至 ${curr.end_date}。`,
            anomaly_ids: [aid],
          });
        } else {
          if (currEndDt.getTime() > overlappingSeg.effective_end_dt.getTime()) {
            overlappingSeg.effective_end_dt = currEndDt;
          }
          if (currEndDt.getTime() > overlappingSeg.nominal_end_dt.getTime()) {
            overlappingSeg.nominal_end_dt = currEndDt;
          }
          const inpatientConsumed = Math.max(diffDays(currStartDt, overlappingSeg.start_dt), 0);
          overlappingSeg.total_days_supply = inpatientConsumed + curr.days_supply;
          overlappingSeg.source_orders.push(curr);
          if (!overlappingSeg.cmtrt_list.includes(curr.cmtrt)) {
            overlappingSeg.cmtrt_list.push(curr.cmtrt);
          }
          if (hasAdtDischarge) {
            overlappingSeg.triage_sources.add("出院動態 (ADT)");
            overlappingSeg.triage_sources_en.add("ADT Discharge");
          }
          overlappingSeg.anomaly_ids.push(aid);
          overlappingSeg.reconciliation_note = hasAdtDischarge
            ? `Bridged inpatient course + discharge Rx through ${curr.end_date} (ADT verified).`
            : `Bridged inpatient course + discharge Rx through ${curr.end_date} (no ADT record; verify manually).`;
          overlappingSeg.reconciliation_note_zh = hasAdtDischarge
            ? `已依 ADT 出院時間銜接住院與出院帶藥至 ${curr.end_date}。`
            : `已銜接住院與出院帶藥至 ${curr.end_date}（無 ADT 紀錄，請人工核對出院日）。`;
        }
        continue;
      }

      // Rule 2: Bed-Transfer Duplicate (dynamically verifies ADT & ACTUAL eMAR administration timestamps — detects CONTRADICTED double-dosing!)
      if (isTransfer && !isTitration) {
        const hasAdt = Boolean(matchingTransfer);
        const hasEmar = Boolean(prevEmar || currEmar);
        const parseAdminMs = (ts?: string) => {
          if (!ts) return NaN;
          const norm = ts.trim().replace(" ", "T");
          return Date.parse(norm.length === 16 ? `${norm}:00Z` : norm.length === 10 ? `${norm}T00:00:00Z` : norm);
        };
        const prevLastMs = parseAdminMs(prevEmar?.last_admin);
        const currFirstMs = parseAdminMs(currEmar?.first_admin);
        // True bedside double-dosing: previous order's last administration occurred AT OR AFTER new order's first administration!
        const emarContradicted =
          Boolean(prevEmar && currEmar) &&
          !Number.isNaN(prevLastMs) &&
          !Number.isNaN(currFirstMs) &&
          prevLastMs >= currFirstMs &&
          prevEmar!.doses_given > 0 &&
          currEmar!.doses_given > 0;
        const emarConfirmedStop =
          !emarContradicted &&
          Boolean(
            (prevEmar && /STOPPED|HOLD|CANCELLED|NOT_GIVEN/i.test(prevEmar.status)) ||
              (!Number.isNaN(prevLastMs) && !Number.isNaN(currFirstMs) && prevLastMs < currFirstMs)
          );

        if (matchingTransfer) {
          citations.push({
            source: "ADT",
            text_zh: `轉床動態（${matchingTransfer.event_id}）：病人於 ${matchingTransfer.in_time} 轉入 ${matchingTransfer.care_unit}，與 ${curr.order_id} 開立日期吻合。`,
            text_en: `ADT Transfer (${matchingTransfer.event_id}): transferred to ${matchingTransfer.care_unit} at ${matchingTransfer.in_time}, matching ${curr.order_id} start date.`,
          });
        }
        const proofSuffixZh = emarContradicted
          ? "；⚠ 警告（CONTRADICTED）：eMAR 顯示前筆最後給藥晚於新筆首次給藥，疑似床邊真實重複給藥，請立即通報 PI 評估用藥安全／AE！"
          : hasAdt && emarConfirmedStop
          ? "；已交叉比對 ADT 轉床動態與 eMAR 確認未重複給藥（VERIFIED）。"
          : hasAdt
          ? "；已比對 ADT 轉床動態（缺完整 eMAR 停給佐證，請人工核對實際停給時間）。"
          : emarConfirmedStop
          ? "；已比對 eMAR 確認未重複給藥（缺 ADT 轉床動態）。"
          : "；僅依 CPOE 開立單位與時間重疊偵測（未附帶完整 ADT／eMAR 佐證資料，請人工核對）。";
        const proofSuffixEn = emarContradicted
          ? " — ALERT (CONTRADICTED): eMAR shows prior order administered AFTER receiving ward first dose (suspected real bedside double-dosing; escalate to PI!)."
          : hasAdt && emarConfirmedStop
          ? " (VERIFIED via ADT transfer + eMAR non-overlapping administration)."
          : hasAdt
          ? " (ADT transfer verified; eMAR stop proof unavailable — confirm manually)."
          : emarConfirmedStop
          ? " (eMAR non-overlap verified; ADT transfer unavailable)."
          : " (CPOE overlap only — ADT/eMAR not available; manual verification required).";

        const aid = `ANM-${String(anomalyCounter++).padStart(3, "0")}`;
        anomalies.push({
          anomaly_id: aid,
          type: "ER_TO_WARD_DUPLICATE",
          severity: "high",
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          order_ids: [prevOrder.order_id, curr.order_id],
          cmtrt_pair: [prevOrder.cmtrt, curr.cmtrt],
          unit_pair: [unit1, unit2],
          order_spans: orderSpans,
          cross_brand_caught: crossBrand,
          overlap_days: overlapDays,
          leftover_days: 0,
          mpr: null,
          carryover_end_date: null,
          overlap_start_date: overlapStartStr,
          overlap_end_date: overlapEndStr,
          summary_en: `Bed-transfer duplicate (${overlapDays}d overlap) between ${unit1} and ${unit2} for ${curr.cmdecod} (${curr.atc_code})${proofSuffixEn}`,
          summary_zh: `轉床重複開藥（重疊 ${overlapDays} 天）：${unit1} 開立之「${prevOrder.cmtrt}」與轉入 ${unit2} 後開立之「${curr.cmtrt}」時間重疊${proofSuffixZh}`,
          recommended_action_en: emarContradicted
            ? "DO NOT silently deduplicate! eMAR indicates possible real bedside double-dosing — escalate immediately to PI for medication error / AE assessment."
            : "Confirm receiving ward eMAR as authoritative, truncate prior unit's overlapping days, and merge into one continuous EDC ConMed row.",
          recommended_action_zh: emarContradicted
            ? "切勿逕行去重合併！eMAR 顯示疑似床邊實際重複給藥，請立即通報 PI 評估用藥安全事件與 AE。"
            : "以轉入單位之實際護理給藥紀錄（eMAR）為準，截斷前單位重疊天數並合併為單一連續 EDC 紀錄。",
          decision_trace: {
            terminology_proof_zh: termProofZh,
            terminology_proof_en: termProofEn,
            calendar_math_proof_zh: baseMathZh,
            calendar_math_proof_en: baseMathEn,
            multi_source_citations: citations,
            rule_checks: [
              {
                label_zh: "規則 1：是否含 STAT / PRN",
                label_en: "Rule 1: STAT / PRN frequency",
                passed: false,
                detail_zh: `皆為常規頻次（${prevOrder.frequency_raw} / ${curr.frequency_raw}）`,
                detail_en: `Both scheduled (${prevOrder.frequency_raw} / ${curr.frequency_raw})`,
              },
              {
                label_zh: "規則 2：跨單位轉床重疊",
                label_en: "Rule 2: Bed-transfer overlap",
                passed: true,
                detail_zh: `命中（${unit1} → ${unit2}，間隔 ${dayGap} 天）→ 轉床重複開藥`,
                detail_en: `Triggered (${unit1} -> ${unit2}, gap ${dayGap}d) -> Bed-Transfer Duplicate`,
              },
              {
                label_zh: "ADT／eMAR 跨表佐證狀態",
                label_en: "ADT / eMAR corroboration status",
                passed: !emarContradicted && (hasAdt || emarConfirmedStop),
                detail_zh: emarContradicted
                  ? `CONTRADICTED（eMAR 顯示前筆 ${prevEmar!.last_admin} 晚於新筆 ${currEmar!.first_admin}，疑似真實重複給藥！）`
                  : hasAdt && emarConfirmedStop
                  ? `VERIFIED（ADT ${matchingTransfer!.event_id} ＋ eMAR 確認未重複給藥）`
                  : hasAdt
                  ? `PARTIAL（僅有 ADT ${matchingTransfer!.event_id}，缺 eMAR 停給佐證）`
                  : hasEmar
                  ? "PARTIAL（具 eMAR 紀錄，缺 ADT 轉床動態）"
                  : "NOT_AVAILABLE（無 ADT／eMAR 佐證資料，須人工查核）",
                detail_en: emarContradicted
                  ? `CONTRADICTED (eMAR prior last_admin ${prevEmar!.last_admin} > curr first_admin ${currEmar!.first_admin} — suspected real double-dosing!)`
                  : hasAdt && emarConfirmedStop
                  ? `VERIFIED (ADT ${matchingTransfer!.event_id} + eMAR stop confirmed)`
                  : hasAdt
                  ? `PARTIAL (ADT ${matchingTransfer!.event_id} only; no eMAR stop proof)`
                  : hasEmar
                  ? "PARTIAL (eMAR only; no ADT)"
                  : "NOT_AVAILABLE (no ADT/eMAR attached; verify manually)",
              },
            ],
          },
        });
        // P0-4 FIX: When eMAR CONTRADICTS deduplication (real bedside double-dosing!), DO NOT silently merge or claim "eMAR verified"!
        if (emarContradicted) {
          overlappingSeg.triage_sources.add("⚠ eMAR 疑似重複給藥（待 PI 核實）");
          overlappingSeg.triage_sources_en.add("⚠ eMAR Contradicted Double-Dosing (PI Review)");
          overlappingSeg.reconciliation_note = `ALERT (CONTRADICTED): eMAR shows overlapping bedside administration (${prevEmar!.last_admin} >= ${currEmar!.first_admin}) — kept separate for PI/CRN safety review (NOT auto-merged).`;
          overlappingSeg.reconciliation_note_zh = `⚠ 警告（未自動去重）：eMAR 顯示前筆末次給藥（${prevEmar!.last_admin}）晚於或等同新筆首次給藥（${currEmar!.first_admin}），保留獨立列供 PI／CRN 核實！`;
          overlappingSeg.anomaly_ids.push(aid);
          activeSegments.push({
            cmtrt_list: [curr.cmtrt],
            source_orders: [curr],
            cmdecod: curr.cmdecod,
            atc_code: curr.atc_code,
            atc_class: curr.atc_class,
            default_indication: curr.default_indication,
            triage_category: currCat === "AE" ? "AE" : "PENDING_PI_CS_NCS",
            triage_sources: new Set([...curr.triage_sources, "⚠ eMAR 疑似重複給藥（未自動合併）"]),
            triage_sources_en: new Set([...curr.triage_sources_en, "⚠ eMAR Contradicted Double-Dosing (Not Merged)"]),
            structured_indication_hint: hintByOrderId.get(curr.order_id) || overlappingSeg.structured_indication_hint,
            dose_raw: curr.dose_raw,
            dose_value: curr.dose_value,
            dose_unit: curr.dose_unit,
            frequency_raw: curr.frequency_raw,
            route: curr.route,
            is_prn: false,
            is_stat: false,
            start_dt: currStartDt,
            effective_end_dt: currEndDt,
            nominal_end_dt: currEndDt,
            total_days_supply: curr.days_supply,
            leftover_days_accumulated: 0,
            reconciliation_note: `ALERT (CONTRADICTED): Kept separate due to eMAR double-dosing conflict (${prevOrder.order_id} vs ${curr.order_id}).`,
            reconciliation_note_zh: `⚠ eMAR 證實床邊重複給藥衝突（${prevOrder.order_id} vs ${curr.order_id}），保留獨立列供 PI 評估安全事件。`,
            anomaly_ids: [aid],
          });
          continue;
        }

        if (currEndDt.getTime() > overlappingSeg.effective_end_dt.getTime()) {
          overlappingSeg.effective_end_dt = currEndDt;
        }
        if (currEndDt.getTime() > overlappingSeg.nominal_end_dt.getTime()) {
          overlappingSeg.nominal_end_dt = currEndDt;
        }
        overlappingSeg.source_orders.push(curr);
        if (hasAdt) {
          overlappingSeg.triage_sources.add("轉床動態 (ADT)");
          overlappingSeg.triage_sources_en.add("ADT Transfer");
        }
        if (emarConfirmedStop) {
          overlappingSeg.triage_sources.add("護理給藥 (eMAR)");
          overlappingSeg.triage_sources_en.add("eMAR");
        }
        if (!overlappingSeg.cmtrt_list.includes(curr.cmtrt)) {
          overlappingSeg.cmtrt_list.push(curr.cmtrt);
        }
        overlappingSeg.reconciliation_note =
          hasAdt || emarConfirmedStop
            ? `Merged bed-transfer duplicate (${overlapDays}d removed; ${hasAdt ? "ADT" : ""}${hasAdt && emarConfirmedStop ? "/" : ""}${emarConfirmedStop ? "eMAR" : ""} verified).`
            : `Merged bed-transfer duplicate (${overlapDays}d removed; CPOE only — verify eMAR manually).`;
        overlappingSeg.reconciliation_note_zh =
          hasAdt || emarConfirmedStop
            ? `已核對轉床重複開藥（移除 ${overlapDays} 天重疊；具 ${hasAdt ? "ADT" : ""}${hasAdt && emarConfirmedStop ? "／" : ""}${emarConfirmedStop ? "eMAR" : ""} 佐證）。`
            : `已核對轉床重複開藥（移除 ${overlapDays} 天重疊；僅 CPOE 紀錄，請人工核對 eMAR）。`;
        overlappingSeg.anomaly_ids.push(aid);
        continue;
      }

      // Rule 3: Dose / Frequency / Route Titration Auto-Split (resets residual carry-over on truncation!)
      if (isTitration) {
        if (matchingLab) {
          citations.push({
            source: "Labs/Vitals",
            text_zh: `${matchingLab.date} 客觀量測異常：${matchingLab.item} = ${matchingLab.value}（${matchingLab.flag}），佐證臨床調整處方之原因。`,
            text_en: `Objective measurement on ${matchingLab.date}: ${matchingLab.item} = ${matchingLab.value} (${matchingLab.flag}), corroborating regimen adjustment.`,
          });
        }
        const aid = `ANM-${String(anomalyCounter++).padStart(3, "0")}`;
        let truncatedEnd = addDays(currStartDt, -1);
        if (truncatedEnd.getTime() < overlappingSeg.start_dt.getTime()) {
          truncatedEnd = overlappingSeg.start_dt;
        }
        const truncStr = formatIsoDate(truncatedEnd);
        anomalies.push({
          anomaly_id: aid,
          type: "DOSE_TITRATION",
          severity: "medium",
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          order_ids: [prevOrder.order_id, curr.order_id],
          cmtrt_pair: [prevOrder.cmtrt, curr.cmtrt],
          unit_pair: [unit1, unit2],
          order_spans: orderSpans,
          cross_brand_caught: crossBrand,
          overlap_days: overlapDays,
          leftover_days: 0,
          mpr: null,
          carryover_end_date: null,
          overlap_start_date: overlapStartStr,
          overlap_end_date: overlapEndStr,
          summary_en: `Dose/frequency/route change (${overlapDays}d nominal overlap): ${prevOrder.dose_raw} ${prevOrder.frequency_raw} (${prevOrder.route}) -> ${curr.dose_raw} ${curr.frequency_raw} (${curr.route}) on ${curr.start_date}${matchingLab ? ` (corroborated by ${matchingLab.item} ${matchingLab.value})` : ""}.`,
          summary_zh: `劑量、頻次或途徑調整（原處方尚餘 ${overlapDays} 天）：由 ${prevOrder.dose_raw} ${prevOrder.frequency_raw}（${prevOrder.route}）變更為 ${curr.dose_raw} ${curr.frequency_raw}（${curr.route}，自 ${curr.start_date} 起）${matchingLab ? `，與檢驗／生命徵象異常（${matchingLab.item} ${matchingLab.value}）吻合` : ""}。`,
          recommended_action_en: `Split into two EDC rows: truncate prior stop date (CMENDTC) to ${truncStr} and initiate new regimen row on ${curr.start_date}.`,
          recommended_action_zh: `於 EDC 分段登錄：將舊處方結束日（CMENDTC）截斷至 ${truncStr}，並自 ${curr.start_date} 起新增調整後紀錄。`,
          decision_trace: {
            terminology_proof_zh: termProofZh,
            terminology_proof_en: termProofEn,
            calendar_math_proof_zh: `${baseMathZh}；截斷算式：${curr.start_date} − 1 天 = ${truncStr}`,
            calendar_math_proof_en: `${baseMathEn}; truncation: ${curr.start_date} − 1d = ${truncStr}`,
            multi_source_citations: citations,
            rule_checks: [
              {
                label_zh: "規則 1–2：排除 STAT/PRN 與同劑量轉床重複",
                label_en: "Rules 1–2: Excluded STAT/PRN & same-regimen transfer",
                passed: false,
                detail_zh: "劑量、頻次或給藥途徑不一致",
                detail_en: "Regimen changed",
              },
              {
                label_zh: "規則 3：日劑量／頻次／途徑變更",
                label_en: "Rule 3: Dose/frequency/route changed",
                passed: true,
                detail_zh: `命中（${prevOrder.dose_raw} ${prevOrder.frequency_raw} ${prevOrder.route} → ${curr.dose_raw} ${curr.frequency_raw} ${curr.route}）→ 分段登錄`,
                detail_en: `Triggered (${prevOrder.dose_raw} ${prevOrder.frequency_raw} ${prevOrder.route} -> ${curr.dose_raw} ${curr.frequency_raw} ${curr.route}) -> Split`,
              },
            ],
          },
        });
        const origEndDt = overlappingSeg.effective_end_dt;
        overlappingSeg.effective_end_dt = truncatedEnd;
        overlappingSeg.nominal_end_dt = truncatedEnd;
        // CRITICAL FIX: clear residual carry-over tag when segment is truncated prior to nominal supply completion
        overlappingSeg.leftover_days_accumulated = 0;
        overlappingSeg.reconciliation_note = `Truncated to ${truncStr} due to regimen adjustment.`;
        overlappingSeg.reconciliation_note_zh = `因處方調整截斷結束日至 ${truncStr}。`;
        overlappingSeg.anomaly_ids.push(aid);

        activeSegments.push({
          cmtrt_list: [curr.cmtrt],
          source_orders: [curr],
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          atc_class: curr.atc_class,
          default_indication: curr.default_indication,
          // Preserve curr's own triage category (e.g., Worsening MH -> PENDING_PI_CS_NCS!) instead of forcing old MH
          triage_category: currCat,
          triage_sources: new Set([
            ...curr.triage_sources,
            ...(matchingLab ? [`${matchingLab.item.includes("Blood Pressure") ? "血壓偏高" : "異常量測"} ${matchingLab.value}`] : []),
          ]),
          triage_sources_en: new Set([
            ...curr.triage_sources_en,
            ...(matchingLab ? [`${matchingLab.item} ${matchingLab.value}`] : []),
          ]),
          structured_indication_hint: hintByOrderId.get(curr.order_id) || overlappingSeg.structured_indication_hint,
          dose_raw: curr.dose_raw,
          dose_value: curr.dose_value,
          dose_unit: curr.dose_unit,
          frequency_raw: curr.frequency_raw,
          route: curr.route,
          is_prn: false,
          is_stat: false,
          start_dt: currStartDt,
          effective_end_dt: currEndDt,
          nominal_end_dt: currEndDt,
          total_days_supply: curr.days_supply,
          leftover_days_accumulated: 0,
          reconciliation_note: `New EDC row initiated on ${curr.start_date} after regimen adjustment.`,
          reconciliation_note_zh: `處方調整後自 ${curr.start_date} 起啟用新紀錄。`,
          anomaly_ids: [aid],
        });
        // Preserve standing order tail when a short inpatient bridge (<=3d) sits strictly inside a longer active order
        const bridgeDays = diffDays(currEndDt, currStartDt) + 1;
        if (INPATIENT_SETTINGS.has(curr.care_setting) && bridgeDays <= 3 && origEndDt.getTime() > currEndDt.getTime()) {
          const tailStartDt = addDays(currEndDt, 1);
          const tailDays = diffDays(origEndDt, tailStartDt) + 1;
          activeSegments.push({
            cmtrt_list: [...overlappingSeg.cmtrt_list],
            source_orders: [prevOrder],
            cmdecod: overlappingSeg.cmdecod,
            atc_code: overlappingSeg.atc_code,
            atc_class: overlappingSeg.atc_class,
            default_indication: overlappingSeg.default_indication,
            triage_category: overlappingSeg.triage_category,
            triage_sources: new Set(overlappingSeg.triage_sources),
            triage_sources_en: new Set(overlappingSeg.triage_sources_en),
            structured_indication_hint: overlappingSeg.structured_indication_hint,
            dose_raw: overlappingSeg.dose_raw,
            dose_value: overlappingSeg.dose_value,
            dose_unit: overlappingSeg.dose_unit,
            frequency_raw: overlappingSeg.frequency_raw,
            route: overlappingSeg.route,
            is_prn: false,
            is_stat: false,
            start_dt: tailStartDt,
            effective_end_dt: origEndDt,
            nominal_end_dt: origEndDt,
            total_days_supply: tailDays,
            leftover_days_accumulated: 0,
            reconciliation_note: `Resumed standing regimen (${formatIsoDate(tailStartDt)} to ${formatIsoDate(origEndDt)}) after short ${bridgeDays}d inpatient bridge.`,
            reconciliation_note_zh: `短期 ${bridgeDays} 天住院橋接結束後，續計原常規療程（${formatIsoDate(tailStartDt)} 至 ${formatIsoDate(origEndDt)}）。`,
            anomaly_ids: [aid],
          });
        }
        continue;
      }

      // Rule 4: Same-Day Same-Setting OR ANY Inpatient Overlap (NEVER stockpile inpatient or OPD<->WARD UDD orders!)
      const isInpatientOverlap =
        INPATIENT_SETTINGS.has(prevOrder.care_setting) || INPATIENT_SETTINGS.has(curr.care_setting);
      const prevReturned = prevDisp && /RETURNED_TRANSFER|CANCELLED/i.test(prevDisp.status);
      if ((curr.start_date === prevOrder.start_date && prevOrder.care_setting === curr.care_setting) || isInpatientOverlap || prevReturned) {
        const aid = `ANM-${String(anomalyCounter++).padStart(3, "0")}`;
        anomalies.push({
          anomaly_id: aid,
          type: "DUPLICATE_ORDER",
          severity: "high",
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          order_ids: [prevOrder.order_id, curr.order_id],
          cmtrt_pair: [prevOrder.cmtrt, curr.cmtrt],
          unit_pair: [unit1, unit2],
          order_spans: orderSpans,
          cross_brand_caught: crossBrand,
          overlap_days: overlapDays,
          leftover_days: 0,
          mpr: null,
          carryover_end_date: null,
          overlap_start_date: overlapStartStr,
          overlap_end_date: overlapEndStr,
          summary_en: isInpatientOverlap
            ? `Inpatient renewed/overlapping order in ${unit2} (${overlapDays}d overlap). Outpatient stockpiling carry-over is disabled for inpatient UDD orders.`
            : `Same-day duplicate or returned order in ${unit2} (${overlapDays}d overlap).`,
          summary_zh: isInpatientOverlap
            ? `住院續開或同單位重疊醫囑（${unit2}，重疊 ${overlapDays} 天；住院單一劑量給藥不套用門診餘藥順延）。`
            : `同日同單位重複開藥或前筆已退藥（${unit2}，重疊 ${overlapDays} 天）。`,
          recommended_action_en: "Deduplicate into a single continuous EDC row and verify eMAR / pharmacy log.",
          recommended_action_zh: "核對 eMAR／藥局發藥紀錄後去重合併為單筆連續 EDC 紀錄。",
          decision_trace: {
            terminology_proof_zh: termProofZh,
            terminology_proof_en: termProofEn,
            calendar_math_proof_zh: baseMathZh,
            calendar_math_proof_en: baseMathEn,
            multi_source_citations: citations,
            rule_checks: [
              {
                label_zh: "規則 4：住院續開／同日同單位重疊（禁止住院套用門診順延）",
                label_en: "Rule 4: Inpatient renewal or same-day duplicate (no inpatient carry-over)",
                passed: true,
                detail_zh: `命中（${curr.start_date}，${unit2}）→ 去重合併`,
                detail_en: `Triggered (${curr.start_date}, ${unit2}) -> Deduplicated merge`,
              },
            ],
          },
        });
        if (currEndDt.getTime() > overlappingSeg.effective_end_dt.getTime()) {
          overlappingSeg.effective_end_dt = currEndDt;
        }
        if (currEndDt.getTime() > overlappingSeg.nominal_end_dt.getTime()) {
          overlappingSeg.nominal_end_dt = currEndDt;
        }
        overlappingSeg.source_orders.push(curr);
        if (!overlappingSeg.cmtrt_list.includes(curr.cmtrt)) {
          overlappingSeg.cmtrt_list.push(curr.cmtrt);
        }
        overlappingSeg.anomaly_ids.push(aid);
        continue;
      }

      // Rule 5: Outpatient Early Refill & Overlapping Days' Supply Carry-over (OPD chronic refills only)
      const leftoverDays = overlapDays;
      const carryoverEndDt = addDays(overlappingSeg.effective_end_dt, curr.days_supply);
      const carryoverEndStr = formatIsoDate(carryoverEndDt);
      const newTotalSupply = overlappingSeg.total_days_supply + curr.days_supply;
      const unionNominalEnd =
        currEndDt.getTime() > overlappingSeg.nominal_end_dt.getTime()
          ? currEndDt
          : overlappingSeg.nominal_end_dt;
      const nominalSpan = Math.max(diffDays(unionNominalEnd, overlappingSeg.start_dt) + 1, 1);
      const netStockpiledDays = Math.max(newTotalSupply - nominalSpan, 0);
      const mpr = Number((newTotalSupply / nominalSpan).toFixed(2));
      const aid = `ANM-${String(anomalyCounter++).padStart(3, "0")}`;

      anomalies.push({
        anomaly_id: aid,
        type: "EARLY_REFILL_LEFTOVER",
        severity: leftoverDays >= 3 ? "high" : "medium",
        cmdecod: curr.cmdecod,
        atc_code: curr.atc_code,
        order_ids: [prevOrder.order_id, curr.order_id],
        cmtrt_pair: [prevOrder.cmtrt, curr.cmtrt],
        unit_pair: [unit1, unit2],
        order_spans: orderSpans,
        cross_brand_caught: crossBrand,
        overlap_days: overlapDays,
        leftover_days: leftoverDays,
        mpr,
        carryover_end_date: carryoverEndStr,
        overlap_start_date: overlapStartStr,
        overlap_end_date: overlapEndStr,
        summary_en: `Outpatient early refill detected (${leftoverDays}d overlapping days' supply; MPR=${mpr.toFixed(2)}${crossBrand ? "; different brand names mapped via WHO ATC" : ""}). Estimated carry-over extends supply to ${carryoverEndStr} (confirm actual pill count).`,
        summary_zh: `門診提早回診重疊領藥：前次處方尚餘 ${leftoverDays} 天即再次領藥（MPR=${mpr.toFixed(2)}${crossBrand ? "；外院與本院不同品名經 WHO ATC 確認為同成分" : ""}）。若計入餘藥順延，預估結束日為 ${carryoverEndStr}（須與受試者核對實際餘藥）。`,
        recommended_action_en: `Merge into a continuous EDC record through ${carryoverEndStr} only after confirming actual pill count / early refill reason in clinic note.`,
        recommended_action_zh: `合併為單一連續 EDC 紀錄並參考順延結束日 ${carryoverEndStr}，同時須核對門診病歷與受試者實際餘藥清點。`,
        decision_trace: {
          terminology_proof_zh: termProofZh,
          terminology_proof_en: termProofEn,
          calendar_math_proof_zh: `${baseMathZh}；順延後預估結束日 = ${segEndStr} + ${curr.days_supply} 天 = ${carryoverEndStr}；MPR = ${newTotalSupply} / ${nominalSpan} = ${mpr.toFixed(2)}`,
          calendar_math_proof_en: `${baseMathEn}; estimated carry-over end = ${segEndStr} + ${curr.days_supply}d = ${carryoverEndStr}; MPR = ${newTotalSupply} / ${nominalSpan} = ${mpr.toFixed(2)}`,
          multi_source_citations: citations,
          rule_checks: [
            {
              label_zh: "規則 1–4：排除 STAT/PRN、轉床、調藥與住院重疊",
              label_en: "Rules 1–4: Excluded STAT/PRN, transfer, titration, inpatient",
              passed: false,
              detail_zh: `門診同劑量（${curr.dose_raw} ${curr.frequency_raw}）`,
              detail_en: `Same outpatient dose (${curr.dose_raw} ${curr.frequency_raw})`,
            },
            {
              label_zh: "規則 5：門診前次處方未用畢提前續領（重疊日數 ≥ 1 天）",
              label_en: "Rule 5: Outpatient early refill prior to supply run-out (overlap >= 1d)",
              passed: true,
              detail_zh: `命中（提前 ${leftoverDays} 天，MPR = ${mpr.toFixed(2)}）→ 重疊藥量順延參考`,
              detail_en: `Triggered (${leftoverDays}d early, MPR = ${mpr.toFixed(2)}) -> Days' Supply Carry-over`,
            },
          ],
        },
      });

      if (carryoverMode === "carryover") {
        overlappingSeg.effective_end_dt = carryoverEndDt;
        overlappingSeg.nominal_end_dt = unionNominalEnd;
        overlappingSeg.total_days_supply = newTotalSupply;
        overlappingSeg.leftover_days_accumulated = netStockpiledDays;
        overlappingSeg.source_orders.push(curr);
        if (!overlappingSeg.cmtrt_list.includes(curr.cmtrt)) {
          overlappingSeg.cmtrt_list.push(curr.cmtrt);
        }
        overlappingSeg.reconciliation_note = `Merged outpatient early refill with +${netStockpiledDays}d net carry-over (estimated end ${carryoverEndStr}).`;
        overlappingSeg.reconciliation_note_zh = `已合併門診提早領藥並計算淨順延 +${netStockpiledDays} 天（預估結束日 ${carryoverEndStr}）。`;
        overlappingSeg.anomaly_ids.push(aid);
      } else {
        activeSegments.push({
          cmtrt_list: [curr.cmtrt],
          source_orders: [curr],
          cmdecod: curr.cmdecod,
          atc_code: curr.atc_code,
          atc_class: curr.atc_class,
          default_indication: curr.default_indication,
          triage_category: currCat,
          triage_sources: new Set(curr.triage_sources),
          triage_sources_en: new Set(curr.triage_sources_en),
          structured_indication_hint: hintByOrderId.get(curr.order_id) || null,
          dose_raw: curr.dose_raw,
          dose_value: curr.dose_value,
          dose_unit: curr.dose_unit,
          frequency_raw: curr.frequency_raw,
          route: curr.route,
          is_prn: false,
          is_stat: false,
          start_dt: currStartDt,
          effective_end_dt: currEndDt,
          nominal_end_dt: currEndDt,
          total_days_supply: curr.days_supply,
          leftover_days_accumulated: 0,
          reconciliation_note: `Split by dispense date (${leftoverDays}d refill overlap flagged).`,
          reconciliation_note_zh: `依領藥日拆分（標記重疊 ${leftoverDays} 天，未順延）。`,
          anomaly_ids: [aid],
        });
      }
    }

    for (const seg of activeSegments) {
      const startStr = formatIsoDate(seg.start_dt);
      const prior = Boolean(trialDay1 && startStr < trialDay1);
      let bestCtcaeOrder: NormalizedOrder | null = null;
      for (const so of seg.source_orders) {
        if (so.ctcae_grade !== null) {
          if (!bestCtcaeOrder || (bestCtcaeOrder.ctcae_grade ?? 0) < so.ctcae_grade) {
            bestCtcaeOrder = so;
          }
        }
      }
      const hasAeOrder = seg.source_orders.some((so) => so.triage_category === "AE");
      const hasProhibited = seg.source_orders.some((so) => Boolean(so.is_prohibited));
      // P1 FIX: Check hasAeOrder BEFORE MH / PENDING_PI_CS_NCS so merged AE orders escalate properly and keep CTCAE grade!
      const finalSegCat: Exclude<EdcTriageCategory, "EXCLUDE_NON_CONMED"> =
        seg.triage_category === "PROPHYLAXIS"
          ? "PROPHYLAXIS"
          : hasAeOrder
          ? "AE"
          : seg.triage_category;

      const bestAeHint =
        seg.source_orders
          .map((so) => (so.triage_category === "AE" ? hintByOrderId.get(so.order_id) : null))
          .find(Boolean) || seg.structured_indication_hint;

      const sourceOrderIds = seg.source_orders.map((s) => s.order_id);
      const rowKey = [...sourceOrderIds].sort().join("+");
      // Check full hospitalization span [in_time, out_time] (±1d) and exclude uncorroborated Grade 1 PRN hypnotics from row SAE spam
      const isMinorPrnSupportive = seg.is_prn && (bestCtcaeOrder?.ctcae_grade ?? 1) <= 1 && finalSegCat !== "AE";
      const saeTriggered =
        !isMinorPrnSupportive &&
        (finalSegCat === "AE" || finalSegCat === "PENDING_PI_CS_NCS") &&
        saeHospitalizationEvents.some((ev) => {
          const inDt = parseIsoDate(ev.date);
          const outDt = ev.end_date ? parseIsoDate(ev.end_date) : addDays(inDt, 3);
          if (Number.isNaN(inDt.getTime())) return false;
          const lowBound = addDays(inDt, -1).getTime();
          const highBound = (Number.isNaN(outDt.getTime()) ? addDays(inDt, 3) : addDays(outDt, 1)).getTime();
          const segMs = seg.start_dt.getTime();
          return segMs >= lowBound && segMs <= highBound;
        });

      // Strict CDISC CT C71620 (UNIT) whitelist — enforces SDTM IG v3.4 CMDOSE / CMDOSTXT mutual exclusivity!
      const normalizeCdiscUnit = (u: string): string => {
        const low = (u || "").trim().toLowerCase();
        if (!low) return "";
        if (low === "mg") return "mg";
        if (low === "g" || low === "gm" || low === "gram" || low === "grams") return "g";
        if (low === "mcg" || low === "ug" || low === "µg" || low === "μg") return "ug";
        if (low === "ml") return "mL";
        if (low === "l") return "L";
        if (low === "iu") return "IU";
        if (low === "meq") return "mEq";
        if (low === "mmol") return "mmol";
        if (low === "%") return "%";
        // Non-CT dosage forms ('tab', 'tablet', 'cap', 'dose', 'unit', '顆', 'mg/100ml') -> return "" so SDTM exports CMDOSTXT only!
        return "";
      };
      const toCdiscFreqCode = (freqCode: string, isPrn: boolean, isStat: boolean): string => {
        if (isStat || freqCode === "STAT") return "ONCE";
        if (freqCode === "HS") return "QHS";
        if (freqCode === "QDAY" || freqCode === "DAILY" || freqCode === "OD") return "QD";
        if (freqCode && freqCode !== "UNKNOWN") return freqCode;
        return isPrn ? "PRN" : "";
      };

      const firstSource = seg.source_orders[0];
      const lastSource = seg.source_orders[seg.source_orders.length - 1];
      const isRangeOrCombo = Boolean(firstSource?.is_range_or_combo);
      const exportUnit = normalizeCdiscUnit(firstSource?.orig_dose_unit || seg.dose_unit);
      const exportNum = !isRangeOrCombo && exportUnit ? (firstSource?.orig_dose_value ?? seg.dose_value) : null;
      const displayStart = firstSource?.start_date_partial || startStr;
      const cdiscFreq = toCdiscFreqCode(lastSource?.freq_code || firstSource?.freq_code || "", seg.is_prn, seg.is_stat);

      // Compute latest clinical encounter date in structured EHR to mark ongoing chronic OPD MH regimens cleanly
      const ehrDates = [
        ...(ehr?.adt_transfers || []).flatMap((ev) => [ev.in_time.slice(0, 10), (ev.out_time || "").slice(0, 10)]),
        ...(ehr?.labs_vitals || []).map((lv) => lv.date.slice(0, 10)),
      ].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
      const latestEhrDate = ehrDates.length > 0 ? ehrDates.sort()[ehrDates.length - 1] : "";
      const segEndStrOut = formatIsoDate(seg.effective_end_dt);
      const isOngoingChronic =
        Boolean(firstSource?.start_date_partial && seg.total_days_supply >= 14) ||
        Boolean(
          latestEhrDate &&
            (finalSegCat === "MH" || (finalSegCat === "PENDING_PI_CS_NCS" && lastSource?.care_setting === "OPD")) &&
            lastSource?.care_setting === "OPD" &&
            !seg.is_prn &&
            !seg.is_stat &&
            seg.total_days_supply >= 21 &&
            segEndStrOut > latestEhrDate
        );

      edcProposals.push({
        edc_id: `CM-${String(edcProposals.length + 1).padStart(3, "0")}`,
        row_key: rowKey,
        // Preserve primary verbatim hospital drug name without artificial " / " concatenation (keep full provenance in source_cmtrt_list)
        cmtrt: seg.cmtrt_list[0],
        source_cmtrt_list: [...seg.cmtrt_list],
        cmdecod: seg.cmdecod,
        cmclascd: seg.atc_code,
        cmclas: seg.atc_class,
        cmdose: seg.dose_raw,
        // Per SDTM IG v3.4: numeric CMDOSE populated ONLY when unit is valid CDISC CT & non-range/non-combo; else CMDOSTXT only!
        cmdose_num: exportNum,
        cmdosu: exportNum !== null ? exportUnit : "",
        cmdosfrq: cdiscFreq || seg.frequency_raw,
        cmroute: seg.route,
        cmstdtc: displayStart,
        cmendtc: isOngoingChronic ? "" : segEndStrOut,
        cmongo: isOngoingChronic ? "Y" : "N",
        prior_to_trial_day1: prior,
        triage_category: finalSegCat,
        triage_sources: Array.from(seg.triage_sources),
        triage_sources_en: Array.from(seg.triage_sources_en),
        ctcae_grade: finalSegCat === "MH" || finalSegCat === "PROPHYLAXIS" ? null : bestCtcaeOrder?.ctcae_grade ?? null,
        ctcae_term: finalSegCat === "MH" || finalSegCat === "PROPHYLAXIS" ? null : bestCtcaeOrder?.ctcae_term ?? null,
        ctcae_rationale_zh: finalSegCat === "MH" || finalSegCat === "PROPHYLAXIS" ? null : bestCtcaeOrder?.ctcae_rationale_zh ?? null,
        ctcae_rationale_en: finalSegCat === "MH" || finalSegCat === "PROPHYLAXIS" ? null : bestCtcaeOrder?.ctcae_rationale_en ?? null,
        is_prohibited: hasProhibited,
        sae_hospitalization_alert: saeTriggered,
        structured_indication_hint: bestAeHint,
        source_order_ids: sourceOrderIds,
        leftover_days: seg.leftover_days_accumulated,
        anomaly_ids: seg.anomaly_ids,
        reconciliation_note: seg.reconciliation_note,
        reconciliation_note_zh: seg.reconciliation_note_zh,
        default_indication: seg.default_indication,
      });
    }
  }

  return {
    all_triaged_orders: allTriaged,
    excluded_orders: excludedOrders,
    normalized_orders: normalized,
    anomalies,
    edc_proposals: edcProposals,
    triage_counts: triageCounts,
    sae_hospitalization_events: saeHospitalizationEvents,
    summary: {
      total_raw_orders: allTriaged.length,
      total_excluded_orders: excludedOrders.length,
      total_included_orders: normalized.length,
      total_proposed_edc_rows: edcProposals.length,
      total_anomalies: anomalies.length,
      cross_brand_duplicates_caught: anomalies.filter((a) => a.cross_brand_caught).length,
      total_leftover_days_detected:
        carryoverMode === "carryover"
          ? edcProposals.reduce((acc, r) => acc + r.leftover_days, 0)
          : anomalies.reduce((acc, a) => acc + (a.leftover_days || 0), 0),
    },
  };
}

function dosesPer24hToFreq(val: string): string {
  const n = parseFloat(val);
  if (Number.isNaN(n)) return "UNKNOWN";
  if (n <= 0) return "PRN";
  if (Math.abs(n - 1) < 0.2) return "QD";
  if (Math.abs(n - 2) < 0.2) return "BID";
  if (Math.abs(n - 3) < 0.2) return "TID";
  if (Math.abs(n - 4) < 0.2) return "QID";
  return `Q${Math.max(Math.round(24 / n), 1)}H`;
}

/** RFC-4180 compliant single CSV line splitter (preserves commas inside quoted drug names/strengths). */
function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

export function parseOrdersCsv(csvText: string): {
  orders: RawOrderInput[];
  ordersBySubject: Record<string, RawOrderInput[]>;
  detectedFormat: "mimic-iv-3.1" | "standard";
  totalRows: number;
  skippedRows: number;
  subjectIds: string[];
} {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return {
      orders: [],
      ordersBySubject: {},
      detectedFormat: "standard",
      totalRows: 0,
      skippedRows: 0,
      subjectIds: [],
    };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.replace(/^"|"$/g, "").toLowerCase());
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));

  const isMimic = headers.includes("starttime") && headers.includes("drug");
  if (isMimic) {
    const iSubj = idx(["subject_id"]);
    const iPharm = idx(["pharmacy_id", "poe_id"]);
    const iDrugType = idx(["drug_type"]);
    const iDrug = idx(["drug"]);
    const iDoseVal = idx(["dose_val_rx"]);
    const iDoseUnit = idx(["dose_unit_rx"]);
    const iProdStr = idx(["prod_strength"]);
    const iDoses24 = idx(["doses_per_24_hrs"]);
    const iRoute = idx(["route"]);
    const iStart = idx(["starttime"]);
    const iStop = idx(["stoptime"]);
    const iUnit = idx(["careunit", "care_setting"]);

    const ordersBySubject: Record<string, RawOrderInput[]> = {};
    let skippedRows = 0;
    const maxRows = Math.min(lines.length, 2001);

    for (let r = 1; r < maxRows; r++) {
      const cols = splitCsvLine(lines[r]);
      // Skip MIMIC IV diluent/carrier BASE rows matching mimic_iv_adapter.py
      const dType = iDrugType >= 0 ? (cols[iDrugType] || "MAIN").trim().toUpperCase() : "MAIN";
      if (dType === "BASE") {
        skippedRows++;
        continue;
      }
      const drug = iDrug >= 0 ? cols[iDrug] || "" : "";
      const startRaw = iStart >= 0 ? cols[iStart] || "" : "";
      if (!drug || !startRaw || startRaw.length < 10) {
        skippedRows++;
        continue;
      }

      const startDate = startRaw.slice(0, 10);
      const startDt = parseIsoDate(startDate);
      if (Number.isNaN(startDt.getTime())) {
        skippedRows++;
        continue;
      }

      const stopRaw = iStop >= 0 ? cols[iStop] || "" : "";
      let daysSupply = 1;
      if (stopRaw && stopRaw.length >= 10) {
        const stopDt = parseIsoDate(stopRaw.slice(0, 10));
        if (!Number.isNaN(stopDt.getTime())) {
          const rawDiff = diffDays(stopDt, startDt);
          // Skip negative-duration cancelled/discontinued orders (parity with mimic_iv_adapter.py)
          if (rawDiff < 0) {
            skippedRows++;
            continue;
          }
          daysSupply = rawDiff + 1;
        }
      }

      const subjKey = iSubj >= 0 && cols[iSubj] ? cols[iSubj] : "SINGLE_SUBJECT";
      const unitRaw = iUnit >= 0 && cols[iUnit] ? cols[iUnit] : "Inpatient Ward";
      const setting = /(?:^|[\s/(-])(emergency|ed)\b/i.test(unitRaw)
        ? "ER"
        : /icu|ccu|intensive/i.test(unitRaw)
        ? "ICU"
        : /clinic|outpatient|opd|discharge/i.test(unitRaw)
        ? "OPD"
        : "WARD";

      const dv = iDoseVal >= 0 ? cols[iDoseVal] || "" : "";
      const du = iDoseUnit >= 0 ? cols[iDoseUnit] || "" : "";
      const ps = iProdStr >= 0 ? cols[iProdStr] || "" : "";
      const doseStr = `${dv} ${du}`.trim() || ps || "1 unit";

      const item: RawOrderInput = {
        // Composite unique order_id prevents pharmacy_id collisions (parity with mimic_iv_adapter.py)
        order_id:
          iPharm >= 0 && cols[iPharm]
            ? `MIMIC-${cols[iPharm]}-${r}`
            : `MIMIC-${String(r).padStart(4, "0")}`,
        drug_name_raw: drug,
        dose: doseStr,
        frequency: iDoses24 >= 0 ? dosesPer24hToFreq(cols[iDoses24]) : "UNKNOWN",
        route: iRoute >= 0 && cols[iRoute] ? cols[iRoute] : "",
        start_date: startDate,
        days_supply: daysSupply,
        care_setting: setting,
        prescriber_dept: unitRaw,
      };
      if (!ordersBySubject[subjKey]) ordersBySubject[subjKey] = [];
      ordersBySubject[subjKey].push(item);
    }

    const subjectIds = Object.keys(ordersBySubject);
    // Strict Single-Patient Isolation: default to first subject ONLY (never mix multiple patients onto one timeline!)
    const firstOrders = subjectIds.length > 0 ? ordersBySubject[subjectIds[0]] : [];
    return {
      orders: firstOrders,
      ordersBySubject,
      detectedFormat: "mimic-iv-3.1",
      totalRows: lines.length - 1,
      skippedRows,
      subjectIds: subjectIds.filter((s) => s !== "SINGLE_SUBJECT"),
    };
  }

  const iSubj = idx(["subject_id", "usubjid", "patient_id", "病歷號"]);
  const iId = idx(["order_id", "id"]);
  const iDrug = idx(["drug_name_raw", "drug_name", "cmtrt", "drug", "medication", "藥名"]);
  const iDose = idx(["dose", "cmdose", "劑量"]);
  const iFreq = idx(["frequency", "freq", "cmdosfrq", "頻次"]);
  const iRoute = idx(["route", "cmroute", "途徑"]);
  const iStart = idx(["start_date", "cmstdtc", "起始日"]);
  const iDays = idx(["days_supply", "days", "天數"]);
  const iSetting = idx(["care_setting", "setting", "來源", "科別"]);
  const iDept = idx(["prescriber_dept", "dept", "department", "單位"]);

  const normalizeCsvSetting = (raw: string): string => {
    const s = (raw || "").trim();
    if (!s) return "OPD";
    const u = s.toUpperCase();
    if (u === "ER" || u === "ED" || s.includes("急診")) return "ER";
    if (u === "ICU" || u === "CCU" || s.includes("加護")) return "ICU";
    if (u === "WARD" || u === "IPD" || u === "INPATIENT" || s.includes("住院") || s.includes("病房")) return "WARD";
    if (u === "OPD" || u === "OUTPATIENT" || s.includes("門診") || s.includes("出院")) return "OPD";
    return u;
  };

  const ordersBySubject: Record<string, RawOrderInput[]> = {};
  let skippedRows = 0;
  for (let r = 1; r < lines.length; r++) {
    const cols = splitCsvLine(lines[r]);
    const drug = iDrug >= 0 ? cols[iDrug] : cols[1] || "";
    const startRaw = iStart >= 0 ? cols[iStart] : cols[5] || "";
    if (!drug || !startRaw) {
      skippedRows++;
      continue;
    }
    const parsedStart = parsePartialOrFullDate(startRaw);
    if (Number.isNaN(parsedStart.anchorDt.getTime())) {
      skippedRows++;
      continue;
    }
    const subjKey = iSubj >= 0 && cols[iSubj] ? cols[iSubj] : "SINGLE_SUBJECT";
    const item: RawOrderInput = {
      order_id: iId >= 0 && cols[iId] ? cols[iId] : `CSV-${String(r).padStart(3, "0")}`,
      drug_name_raw: drug,
      dose: iDose >= 0 ? cols[iDose] || "" : "",
      frequency: iFreq >= 0 ? cols[iFreq] || "UNKNOWN" : "UNKNOWN",
      route: iRoute >= 0 ? cols[iRoute] || "" : "",
      start_date: parsedStart.isoDisplay,
      days_supply: iDays >= 0 ? Number(cols[iDays]) || 1 : 1,
      care_setting: iSetting >= 0 && cols[iSetting] ? normalizeCsvSetting(cols[iSetting]) : "OPD",
      prescriber_dept: iDept >= 0 ? cols[iDept] || "" : "",
    };
    if (!ordersBySubject[subjKey]) ordersBySubject[subjKey] = [];
    ordersBySubject[subjKey].push(item);
  }
  const subjectIds = Object.keys(ordersBySubject);
  const firstOrders = subjectIds.length > 0 ? ordersBySubject[subjectIds[0]] : [];
  return {
    orders: firstOrders,
    ordersBySubject,
    detectedFormat: "standard",
    totalRows: lines.length - 1,
    skippedRows,
    subjectIds: subjectIds.filter((s) => s !== "SINGLE_SUBJECT"),
  };
}

export const SAMPLE_UPLOAD_CSV = `order_id,drug_name_raw,dose,frequency,route,start_date,days_supply,care_setting,prescriber_dept
ORD-001,0.9% Normal Saline Flush,10 mL,Q8H,IV,2026-03-18,5,WARD,Oncology Ward 8B
ORD-002,Norvasc 5mg Tab,5 mg,QD,PO,2026-03-01,28,OPD,Cardiology OPD
ORD-003,Norvasc 5mg Tab,5 mg,QD,PO,2026-03-22,28,OPD,Cardiology OPD
ORD-004,Panadol 500mg Tab,500 mg,QID,PO,2026-03-18,3,WARD,General Med Ward 5A
ORD-005,Panadol 500mg Tab,500 mg,QID,PO,2026-03-19,5,WARD,Oncology Ward 8B
`;

export const SAMPLE_MIMIC_IV_CSV = `subject_id,hadm_id,pharmacy_id,starttime,stoptime,drug,dose_val_rx,dose_unit_rx,doses_per_24_hrs,route,careunit
99000001,29000001,500101,2026-02-05 09:00:00,2026-03-04 09:00:00,Amlodipine,5,mg,1,PO,Outpatient Clinic
99000001,29000001,500102,2026-02-05 09:00:00,2026-03-04 09:00:00,Metformin,500,mg,2,PO,Outpatient Clinic
99000001,29000001,500103,2026-02-26 10:00:00,2026-03-25 10:00:00,Amlodipine,5,mg,1,PO,Outpatient Clinic
99000001,29000001,500104,2026-02-26 10:00:00,2026-03-25 10:00:00,Metformin,500,mg,2,PO,Outpatient Clinic
99000001,29000001,500105,2026-03-10 14:00:00,2026-04-06 14:00:00,Amlodipine,10,mg,1,PO,Outpatient Clinic
99000001,29000001,500106,2026-03-14 21:30:00,2026-03-16 21:30:00,Acetaminophen,500,mg,4,PO,Emergency Department
99000001,29000001,500107,2026-03-14 21:30:00,2026-03-14 22:00:00,Ketorolac,30,mg,1,IV,Emergency Department
99000001,29000001,500108,2026-03-15 03:00:00,2026-03-19 03:00:00,"Amoxicillin / Clavulanic Acid",1000,mg,2,PO,Medicine Ward 5A
99000001,29000001,500109,2026-03-15 11:00:00,2026-03-19 11:00:00,Acetaminophen,500,mg,4,PO,Oncology Ward 8B
99000001,29000001,500110,2026-03-15 11:00:00,2026-03-21 11:00:00,"Amoxicillin / Clavulanic Acid",1000,mg,2,PO,Oncology Ward 8B
99000001,29000001,500111,2026-03-15 11:00:00,2026-03-21 11:00:00,"0.9% Sodium Chloride, Flush",10,mL,3,IV,Oncology Ward 8B
99000001,29000001,500112,2026-03-16 17:00:00,2026-03-19 17:00:00,Potassium Chloride,600,mg,3,PO,Oncology Ward 8B
99000001,29000001,500113,2026-03-17 14:00:00,2026-03-21 14:00:00,Cetirizine,10,mg,1,PO,Oncology Ward 8B
99000001,29000001,500114,2026-03-21 14:00:00,2026-03-23 14:00:00,"Amoxicillin / Clavulanic Acid",1000,mg,2,PO,Discharge Rx
`;

export function downloadTextFile(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob(["\uFEFF" + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
