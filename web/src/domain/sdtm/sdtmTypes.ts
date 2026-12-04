/**
 * CDISC SDTM IG v3.4 Type Definitions:
 * - Full 26-column CM domain
 * - 10-column SUPPCM domain (7 standard QNAMs)
 * - 7-column RELREC domain (record-level RELTYPE="")
 * - CDISC Dataset-JSON v1.1 envelope
 * - 12-rule Mini Pinnacle 21 validation report
 */

export interface SdtmCmInputRow {
  edc_id: string;
  cmtrt: string;
  cmclas: string;
  rxcui?: string | null;
  prior_to_trial_day1: boolean;
  ctcae_grade: 1 | 2 | 3 | 4 | null;
  is_prohibited?: boolean;
  sae_hospitalization_alert?: boolean;
  leftover_days: number;
  source_order_ids: string[];
  finalCmdecod: string;
  finalAtc: string;
  finalDose: string;
  finalFreq: string;
  finalRoute: string;
  finalIndication: string;
  finalLinkage: string;
  finalStart: string;
  finalEnd: string;
  finalOngoing: "Y" | "N";
}

export const SDTM_CM_COLUMNS = [
  "STUDYID",
  "DOMAIN",
  "USUBJID",
  "CMSEQ",
  "CMSPID",
  "CMTRT",
  "CMDECOD",
  "CMCAT",
  "CMCLAS",
  "CMCLASCD",
  "CMDOSE",
  "CMDOSU",
  "CMDOSTXT",
  "CMDOSFRQ",
  "CMROUTE",
  "CMINDC",
  "CMSTDTC",
  "CMENDTC",
  "CMSTDY",
  "CMENDY",
  "CMSTRTPT",
  "CMSTTPT",
  "CMENRTPT",
  "CMENTPT",
  "EPOCH",
  "CMLINK_CAT",
] as const;

export type SdtmCmColumn = (typeof SDTM_CM_COLUMNS)[number];

export interface SdtmCmRow {
  STUDYID: string;
  DOMAIN: "CM";
  USUBJID: string;
  CMSEQ: number;
  CMSPID: string;
  CMTRT: string;
  CMDECOD: string;
  CMCAT: string;
  CMCLAS: string;
  CMCLASCD: string;
  CMDOSE: number | "";
  CMDOSU: string;
  CMDOSTXT: string;
  CMDOSFRQ: string;
  CMROUTE: string;
  CMINDC: string;
  CMSTDTC: string;
  CMENDTC: string;
  CMSTDY: number | "";
  CMENDY: number | "";
  CMSTRTPT: string;
  CMSTTPT: string;
  CMENRTPT: string;
  CMENTPT: string;
  EPOCH: string;
  CMLINK_CAT: string;
}

export const SUPPCM_COLUMNS = [
  "STUDYID",
  "RDOMAIN",
  "USUBJID",
  "IDVAR",
  "IDVARVAL",
  "QNAM",
  "QLABEL",
  "QVAL",
  "QORIG",
  "QEVAL",
] as const;

export const SUPPCM_QNAM_SPECS = [
  { qnam: "CMRXCUI", qlabel: "RxNorm Concept Unique Identifier", qorig: "DERIVED", qeval: "CONMED_ENGINE" },
  { qnam: "CMLINK", qlabel: "ConMed Clinical Linkage Category", qorig: "ASSIGNED", qeval: "CRN_PI_REVIEW" },
  { qnam: "CMCTCAEG", qlabel: "AI Reference CTCAE v5.0 Grade", qorig: "DERIVED", qeval: "CONMED_ENGINE" },
  { qnam: "CMPROHIB", qlabel: "Protocol Prohibited Medication Flag", qorig: "DERIVED", qeval: "PROTOCOL_RULES" },
  { qnam: "CMSAEFL", qlabel: "Hospitalization SAE Alert Flag", qorig: "DERIVED", qeval: "ICH_E2A_SCREEN" },
  { qnam: "CMLEFTOV", qlabel: "Outpatient Carryover Leftover Days", qorig: "DERIVED", qeval: "CONMED_ENGINE" },
  { qnam: "CMSRCORD", qlabel: "Merged Source EHR Order IDs", qorig: "CRF", qeval: "EHR_LINEAGE" },
] as const;

export type SuppcmQnam = (typeof SUPPCM_QNAM_SPECS)[number]["qnam"];

export interface SuppcmRow {
  STUDYID: string;
  RDOMAIN: "CM";
  USUBJID: string;
  IDVAR: "CMSEQ";
  IDVARVAL: string;
  QNAM: string;
  QLABEL: string;
  QVAL: string;
  QORIG: string;
  QEVAL: string;
}

export const RELREC_COLUMNS = [
  "STUDYID",
  "RDOMAIN",
  "USUBJID",
  "IDVAR",
  "IDVARVAL",
  "RELTYPE",
  "RELID",
] as const;

export interface RelrecRow {
  STUDYID: string;
  RDOMAIN: "CM" | "AE" | "MH";
  USUBJID: string;
  IDVAR: "CMSEQ" | "AESEQ" | "MHSEQ";
  IDVARVAL: string;
  RELTYPE: string;
  RELID: string;
}

export interface SdtmPackage {
  studyId: string;
  usubjid: string;
  rfstdtc: string;
  clinicalCutoff: string;
  cm: SdtmCmRow[];
  suppcm: SuppcmRow[];
  relrec: RelrecRow[];
}

export interface SdtmRuleResult {
  ruleId: string;
  severity: "ERROR" | "WARNING";
  titleZh: string;
  titleEn: string;
  passed: boolean;
  violations: string[];
}

export interface SdtmValidationReport {
  totalRules: number;
  passedCount: number;
  errorCount: number;
  warningCount: number;
  allPassed: boolean;
  rules: SdtmRuleResult[];
}
