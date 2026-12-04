/**
 * Diagnosis temporal classification against Trial Day 1 and advisory NCI-CTCAE v5.0 estimator.
 */

import { DiagnosisIcd10, LabVitalRecord } from "../types";
import { normalizeRouteGroup } from "../terminology";

export const ATC_TO_ICD_PREFIXES: Record<string, string[]> = {
  C08: ["I10", "I11", "I48"],
  C01: ["I48", "I50"],
  C09: ["I10", "I11", "I50"],
  C07: ["I10", "I25", "I48", "I50"],
  C03: ["I50", "R60", "I10"],
  A10: ["E11", "E10", "R73"],
  C10: ["E78"],
  B01: ["I25", "I63", "I48"],
  A02: ["K21", "K29", "K25"],
  J01: ["N39", "J18", "J01", "J06", "L03"],
  A12: ["E87"],
  R06: ["L27", "L50", "J30"],
  N02: ["R50", "M54", "N39"],
  M01: ["M54", "R52", "M19"],
  L01: ["C34", "C61", "C50", "D07"],
};

export const ATC_TO_CONDITION_KEYWORDS: Record<string, string[]> = {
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

export const INDEX_DISEASE_RE =
  /(carcinoma|neoplasm|cancer|malignant|nsclc|adenocarcinoma|tumor|leukemia|lymphoma|惡性腫瘤|肺癌|攝護腺)/i;

/**
 * Dynamically classify every Diagnosis/Condition relative to Trial Day 1.
 * Undated FHIR Conditions ('UNKNOWN' or non-ISO) are never lexically forced into NEW_AE.
 */
export function classifyDiagnosesByTrialDay1(
  diagnoses: DiagnosisIcd10[],
  trialDay1?: string
): DiagnosisIcd10[] {
  return diagnoses.map((dx) => {
    const isNeoplasm = INDEX_DISEASE_RE.test(`${dx.description} ${dx.description_zh}`);
    if (dx.status === "INDEX_DISEASE") return dx;
    if (!trialDay1) return isNeoplasm ? { ...dx, status: "INDEX_DISEASE" } : dx;

    const onset = (dx.onset_date || "").trim();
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

export interface CtcaeEstimate {
  grade: 1 | 2 | 3 | 4;
  term: string;
  rationale_zh: string;
  rationale_en: string;
}

export function estimateCtcaeV5(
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
): CtcaeEstimate {
  const dxDesc = matchedDx?.description || "";
  const dxLower = dxDesc.toLowerCase();
  const labItem = matchedLab?.item.toLowerCase() || "";
  const labVal = matchedLab?.value || "";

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

  if (isUncorroborated) {
    return {
      grade: 1,
      term,
      rationale_zh: `AI 輔助訊號（疑似 CTCAE v5.0 Grade 1）：無對應新診斷或異常檢驗之輔助用藥，須由 PI 進行醫療判定（是否列為 AE 及分級）`,
      rationale_en: `AI Triage Signal (Suspected CTCAE v5.0 Grade 1): supportive Rx without objective dx/lab; requires PI medical determination`,
    };
  }

  let severeBp = false;
  if (labItem.includes("blood pressure")) {
    const bpMatch = labVal.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
    if (bpMatch && (parseFloat(bpMatch[1]) >= 160 || parseFloat(bpMatch[2]) >= 100)) {
      severeBp = true;
    }
  }

  let severeHypoxia = false;
  if (labItem.includes("spo2") || labItem.includes("oxygen")) {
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
