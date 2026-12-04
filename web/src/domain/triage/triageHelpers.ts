/**
 * Structured EHR clinical evidence matchers supporting Stage 2 EDC triage.
 */

import {
  AllergyRecord,
  DiagnosisIcd10,
  EdcTriageCategory,
  LabVitalRecord,
  MultiSourceEhrContext,
  NormalizedOrder,
  ProcedureRecord,
} from "../types";
import { diffDays, parseIsoDate } from "../parsers";
import {
  ATC_TO_CONDITION_KEYWORDS,
  ATC_TO_ICD_PREFIXES,
  classifyDiagnosesByTrialDay1,
} from "./ctcaeEstimator";

export type TriageOrderInput = Omit<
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
>;

export interface TriageOutput {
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
}

export const NO_CTCAE = {
  ctcae_grade: null as 1 | 2 | 3 | 4 | null,
  ctcae_term: null as string | null,
  ctcae_rationale_zh: null as string | null,
  ctcae_rationale_en: null as string | null,
};

export interface MatchedClinicalEvidence {
  matchedProcedure: ProcedureRecord | undefined;
  matchedAllergy: AllergyRecord | undefined;
  matchedLab: LabVitalRecord | undefined;
  matchedIndexDx: DiagnosisIcd10 | undefined;
  matchedNewAeDx: DiagnosisIcd10 | undefined;
  matchedChronicMhDx: DiagnosisIcd10 | undefined;
}

export function formatLabZh(lv: LabVitalRecord): string {
  const label = lv.item.includes("Blood Pressure")
    ? "血壓偏高"
    : lv.item.includes("Temperature")
    ? "發燒"
    : lv.item.includes("Potassium")
    ? "低血鉀"
    : "檢驗異常";
  return `${label} ${lv.value}（${lv.date.slice(5)}）`;
}

export function formatLabEn(lv: LabVitalRecord): string {
  return `${lv.item}: ${lv.value} (${lv.date.slice(5)})`;
}

export function matchClinicalEvidence(
  ord: TriageOrderInput,
  trialDay1: string | undefined,
  ehr: MultiSourceEhrContext | undefined
): MatchedClinicalEvidence {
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

  const allowSameDayFallback = !ord.is_mapped && !ord.is_prn;

  const matchedIndexDx = diagnoses.find(
    (dx) =>
      dx.status === "INDEX_DISEASE" &&
      (matchesDxByConcept(dx) ||
        (allowSameDayFallback && Math.abs(diffDays(ordStartDt, parseIsoDate(dx.onset_date))) <= 1))
  );

  const matchedNewAeDx =
    diagnoses.find((dx) => {
      if (dx.status !== "NEW_AE" || !matchesDxByConcept(dx)) return false;
      const delta = diffDays(ordStartDt, parseIsoDate(dx.onset_date));
      return delta >= -2 && delta <= 14;
    }) ||
    (allowSameDayFallback
      ? diagnoses.find(
          (dx) => dx.status === "NEW_AE" && Math.abs(diffDays(ordStartDt, parseIsoDate(dx.onset_date))) <= 1
        )
      : undefined);

  const matchedChronicMhDx =
    diagnoses.find((dx) => dx.status === "CHRONIC_MH" && matchesDxByConcept(dx)) ||
    (allowSameDayFallback
      ? diagnoses.find(
          (dx) =>
            dx.status === "CHRONIC_MH" && Math.abs(diffDays(ordStartDt, parseIsoDate(dx.onset_date))) <= 1
        )
      : undefined);

  return {
    matchedProcedure,
    matchedAllergy,
    matchedLab,
    matchedIndexDx,
    matchedNewAeDx,
    matchedChronicMhDx,
  };
}

/** Steps 1A & 1B: Exclude Protocol Study IP, small flush/diluent, 0-dose eMAR, or cancelled dispense. */
export function evaluateExclusionTriage(
  ord: TriageOrderInput,
  ehr: MultiSourceEhrContext | undefined
): TriageOutput | null {
  const protocol = ehr?.protocol_config;
  const rawLower = ord.cmtrt.toLowerCase();
  const isProtocolIp =
    ord.atc_code === "STUDY-IP" ||
    (!ord.is_mapped &&
      Boolean(
        protocol?.study_drug_keywords?.some(
          (kw) => kw.trim().length > 0 && rawLower.includes(kw.trim().toLowerCase())
        )
      ));

  if (isProtocolIp || ord.is_non_conmed) {
    return {
      category: "EXCLUDE_NON_CONMED",
      reason_zh: isProtocolIp
        ? `符合計畫書 ${protocol?.protocol_id || "Protocol"} 之試驗研究用藥（登錄於 EX 表單，不填入 ConMed）`
        : "靜脈沖管或點滴稀釋液（依臨床試驗規範排除，不需登錄 ConMed）",
      reason_en: isProtocolIp
        ? `Matches ${protocol?.protocol_id || "Protocol"} investigational product (logged in EX domain, excluded from ConMed)`
        : "IV flush/diluent (excluded per clinical trial ConMed guidelines)",
      sources_zh: [isProtocolIp ? "Protocol 試驗藥排除 (EX)" : "沖管／稀釋液排除"],
      sources_en: [isProtocolIp ? "Protocol Study Drug (EX)" : "IV Flush Excluded"],
      indicationHint: null,
      ...NO_CTCAE,
      is_prohibited: false,
    };
  }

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
      ...NO_CTCAE,
      is_prohibited: false,
    };
  }

  return null;
}
