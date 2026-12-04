/**
 * Atomic Hook 1: Patient Workspace Reducer (consolidates all EHR tables, Protocol Config,
 * Trial Day 1, Carryover Mode, CSV multi-subject isolation, and SMART FHIR payload loading).
 */

import { useMemo, useReducer } from "react";
import longitudinalCasesData from "../data/longitudinalCases.json";
import {
  AdtTransfer,
  AllergyRecord,
  DiagnosisIcd10,
  DispenseRecord,
  EmarRecord,
  LabVitalRecord,
  ProcedureRecord,
  RawOrderInput,
  ReconciliationResult,
  TrialProtocolConfig,
  classifyDiagnosesByTrialDay1,
  reconcileOrdersTS,
} from "../domain";
import { parseOrdersCsv } from "../adapters";
import { SmartFhirLoadedPatient } from "../engine/smartFhirClient";
import { Lang } from "../i18n/translations";

export interface LongitudinalCase {
  id: string;
  title_zh: string;
  title_en: string;
  subtitle_zh: string;
  subtitle_en: string;
  patient_code: string;
  demographics_zh: string;
  demographics_en: string;
  clinical_course_zh: string;
  clinical_course_en: string;
  trial_day1: string;
  protocol_config: TrialProtocolConfig;
  adt_transfers: AdtTransfer[];
  diagnoses_icd10: DiagnosisIcd10[];
  labs_vitals: LabVitalRecord[];
  emar_records: EmarRecord[];
  dispense_records?: DispenseRecord[];
  procedures?: ProcedureRecord[];
  allergies?: AllergyRecord[];
  orders: RawOrderInput[];
  clinical_note: string;
}

export interface ExternalSourceMeta {
  kind: "smart-fhir" | "csv";
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
}

export interface CsvSubjectEntry {
  maskedCode: string;
  orders: RawOrderInput[];
}

export const LONGITUDINAL_CASES = longitudinalCasesData as LongitudinalCase[];

export const COMMON_PREMED_CANDIDATES = [
  "ONDANSETRON",
  "DIPHENHYDRAMINE",
  "DEXAMETHASONE",
  "ACETAMINOPHEN",
  "FAMOTIDINE",
];

export const NEUTRAL_EXTERNAL_PROTOCOL = (protocolId: string): TrialProtocolConfig => ({
  protocol_id: protocolId,
  study_drug_keywords: [],
  premed_ingredients: [],
  require_same_day_as_ip: false,
  ctcae_version: "NCI-CTCAE v5.0",
  exclude_index_disease_therapy: true,
  ctcae_min_ae_grade: 2,
  prohibited_ingredients: [],
  prohibited_atc_prefixes: [],
});

export interface PatientWorkspaceState {
  activeCaseId: string;
  patientCode: string;
  demographics: { zh: string; en: string };
  clinicalCourse: { zh: string; en: string };
  externalSourceMeta: ExternalSourceMeta | null;
  uploadNotice: string | null;
  orders: RawOrderInput[];
  adtTransfers: AdtTransfer[];
  emarRecords: EmarRecord[];
  dispenseRecords: DispenseRecord[];
  diagnoses: DiagnosisIcd10[];
  labsVitals: LabVitalRecord[];
  procedures: ProcedureRecord[];
  allergies: AllergyRecord[];
  clinicalNote: string;
  allowSoapSandboxEdit: boolean;
  trialDay1: string;
  protocolConfig: TrialProtocolConfig;
  carryoverMode: "carryover" | "split";
  csvSubjects: CsvSubjectEntry[];
  activeCsvSubjectIdx: number;
  csvFileName: string;
  csvDetectedFormat: "ehr-rx-export" | "standard";
}

export type PatientWorkspaceAction =
  | { type: "LOAD_CASE"; payload: LongitudinalCase }
  | { type: "LOAD_SMART_FHIR"; payload: SmartFhirLoadedPatient }
  | {
      type: "LOAD_CSV_SUBJECT";
      payload: {
        subjects: CsvSubjectEntry[];
        subjectIdx: number;
        fileName: string;
        detectedFormat: "ehr-rx-export" | "standard";
        totalRows: number;
        skippedRows: number;
        lang: Lang;
      };
    }
  | { type: "SET_UPLOAD_NOTICE"; payload: string | null }
  | { type: "SET_TRIAL_DAY1"; payload: string }
  | { type: "SET_CARRYOVER_MODE"; payload: "carryover" | "split" }
  | { type: "SET_CLINICAL_NOTE"; payload: string }
  | { type: "TOGGLE_SOAP_SANDBOX" }
  | { type: "SET_PROTOCOL_CONFIG"; payload: TrialProtocolConfig }
  | { type: "TOGGLE_PREMED"; payload: string }
  | { type: "ADD_CUSTOM_PREMED"; payload: string }
  | { type: "PATCH_PROTOCOL"; payload: Partial<TrialProtocolConfig> };

export function createInitialWorkspaceState(lc: LongitudinalCase = LONGITUDINAL_CASES[0]): PatientWorkspaceState {
  return {
    activeCaseId: lc.id,
    patientCode: lc.patient_code,
    demographics: { zh: lc.demographics_zh, en: lc.demographics_en },
    clinicalCourse: { zh: lc.clinical_course_zh, en: lc.clinical_course_en },
    externalSourceMeta: null,
    uploadNotice: null,
    orders: lc.orders,
    adtTransfers: lc.adt_transfers,
    emarRecords: lc.emar_records,
    dispenseRecords: lc.dispense_records || [],
    diagnoses: lc.diagnoses_icd10,
    labsVitals: lc.labs_vitals,
    procedures: lc.procedures || [],
    allergies: lc.allergies || [],
    clinicalNote: lc.clinical_note,
    allowSoapSandboxEdit: false,
    trialDay1: lc.trial_day1,
    protocolConfig: lc.protocol_config,
    carryoverMode: "carryover",
    csvSubjects: [],
    activeCsvSubjectIdx: 0,
    csvFileName: "",
    csvDetectedFormat: "standard",
  };
}

export function patientWorkspaceReducer(
  state: PatientWorkspaceState,
  action: PatientWorkspaceAction
): PatientWorkspaceState {
  switch (action.type) {
    case "LOAD_CASE":
      return {
        ...createInitialWorkspaceState(action.payload),
        carryoverMode: state.carryoverMode,
      };

    case "LOAD_SMART_FHIR": {
      const res = action.payload;
      return {
        ...state,
        activeCaseId: "live-smart-fhir",
        patientCode: res.maskedSubjectCode,
        demographics: { zh: res.demographicsZh, en: res.demographicsEn },
        clinicalCourse: { zh: res.clinicalCourseZh, en: res.clinicalCourseEn },
        csvSubjects: [],
        activeCsvSubjectIdx: 0,
        externalSourceMeta: {
          kind: "smart-fhir",
          titleZh: `SMART on FHIR R4 沙盒實機連線受試者（已去識別化：${res.maskedSubjectCode}）`,
          titleEn: `Live SMART on FHIR R4 Sandbox Subject (Masked: ${res.maskedSubjectCode})`,
          subtitleZh: `來源伺服器 ${res.iss} ｜ 已分頁拉取 ${res.rawCounts.medicationRequests} 筆醫囑、${res.rawCounts.medicationStatements ?? 0} 筆既有藥歷、${res.rawCounts.medicationAdministrations} 筆給藥 (eMAR)、${res.rawCounts.dispenses} 筆藥局調劑、${res.rawCounts.encounters} 筆就醫動態、${res.rawCounts.conditions} 筆診斷、${res.rawCounts.observations} 筆檢驗、${res.rawCounts.documentReferences ?? 0} 份病歷文件、${res.rawCounts.procedures} 筆處置與 ${res.rawCounts.allergies} 筆過敏史`,
          subtitleEn: `Source ${res.iss} | Paginated ${res.rawCounts.medicationRequests} MedicationRequests, ${res.rawCounts.medicationStatements ?? 0} MedicationStatements, ${res.rawCounts.medicationAdministrations} Administrations (eMAR), ${res.rawCounts.dispenses} Dispenses, ${res.rawCounts.encounters} Encounters, ${res.rawCounts.conditions} Conditions, ${res.rawCounts.observations} Observations, ${res.rawCounts.documentReferences ?? 0} DocumentReferences, ${res.rawCounts.procedures} Procedures, ${res.rawCounts.allergies} Allergies`,
        },
        orders: res.orders,
        adtTransfers: res.adtTransfers,
        emarRecords: res.emarRecords,
        dispenseRecords: res.dispenseRecords,
        diagnoses: res.diagnoses,
        labsVitals: res.labsVitals,
        procedures: res.procedures,
        allergies: res.allergies,
        clinicalNote: res.clinicalNote,
        allowSoapSandboxEdit: false,
        trialDay1: res.trialDay1,
        protocolConfig: NEUTRAL_EXTERNAL_PROTOCOL("SMART-FHIR-2026"),
        uploadNotice: null,
      };
    }

    case "LOAD_CSV_SUBJECT": {
      const { subjects, subjectIdx, fileName, detectedFormat, totalRows, skippedRows, lang } = action.payload;
      const subjEntry = subjects[subjectIdx];
      if (!subjEntry) return state;
      const parsed = subjEntry.orders;
      const sortedDates = parsed.map((o) => o.start_date).filter(Boolean).sort();
      const spanText = sortedDates.length > 0 ? `${sortedDates[0]} ~ ${sortedDates[sortedDates.length - 1]}` : "-";
      const inferredDay1 =
        sortedDates.length > 0
          ? sortedDates[Math.floor(sortedDates.length * 0.5)].slice(0, 10)
          : new Date().toISOString().slice(0, 10);

      return {
        ...state,
        activeCaseId: "custom-csv",
        patientCode: subjEntry.maskedCode,
        demographics: {
          zh: `自訂匯入檔案（${detectedFormat === "ehr-rx-export" ? "醫院處方匯出格式" : "標準 CSV"} · 已去識別化隔離）`,
          en: `Custom Imported File (${detectedFormat === "ehr-rx-export" ? "Hospital Rx Export Schema" : "Standard CSV"} · Masked & Isolated)`,
        },
        clinicalCourse: {
          zh: `本資料為本地端瀏覽器匯入之 ${fileName}（全程不上傳伺服器），本受試者共解析 ${parsed.length} 筆醫囑（處方時間範圍 ${spanText}；已自動清空前一位受試者之 SOAP 病歷以杜絕跨病患資料污染）。因單一 CSV 未附帶診斷／檢驗表，試驗日後新增用藥將標記為「待 PI 判定」，請先核對並設定正確之 Trial Day 1。`,
          en: `Client-side imported CSV (${fileName}; zero server upload) containing ${parsed.length} orders for this isolated subject (${spanText}). Prior patient SOAP notes were cleared automatically to prevent cross-patient contamination. Please confirm Trial Day 1 before reviewing Stage 4.`,
        },
        externalSourceMeta: {
          kind: "csv",
          titleZh: `本地端 CSV 匯入檔案：${fileName}`,
          titleEn: `Local CSV Import: ${fileName}`,
          subtitleZh: `${detectedFormat === "ehr-rx-export" ? "醫院處方匯出 CSV" : "標準醫囑 CSV"} ｜ 本受試者 ${parsed.length} 筆（全檔 ${totalRows} 列${skippedRows > 0 ? `，已濾除 ${skippedRows} 列無效／BASE 稀釋液` : ""}；全程瀏覽器離線運算）`,
          subtitleEn: `${detectedFormat === "ehr-rx-export" ? "Hospital Rx Export Schema" : "Standard CSV"} | ${parsed.length} orders for subject (${totalRows} total rows${skippedRows > 0 ? `, ${skippedRows} BASE/invalid skipped` : ""}; 100% offline)`,
        },
        orders: parsed,
        adtTransfers: [],
        emarRecords: [],
        dispenseRecords: [],
        diagnoses: [],
        labsVitals: [],
        procedures: [],
        allergies: [],
        clinicalNote: "",
        allowSoapSandboxEdit: false,
        protocolConfig: NEUTRAL_EXTERNAL_PROTOCOL(
          detectedFormat === "ehr-rx-export" ? "EHR-RX-CSV-2026" : "CUSTOM-CSV-2026"
        ),
        trialDay1: /^\d{4}-\d{2}-\d{2}$/.test(inferredDay1) ? inferredDay1 : "",
        csvSubjects: subjects,
        activeCsvSubjectIdx: subjectIdx,
        csvFileName: fileName,
        csvDetectedFormat: detectedFormat,
        uploadNotice:
          subjects.length > 1
            ? lang === "zh"
              ? `偵測到 ${subjects.length} 位受試者，已強制單一受試者隔離顯示（杜絕跨病患混檔）；可於上方下拉選單切換檢視不同去識別化受試者，並請確認 Trial Day 1。`
              : `${subjects.length} distinct subjects detected — strictly isolated to one subject at a time (use selector above to switch). Please verify Trial Day 1.`
            : lang === "zh"
            ? `已自動清空前一位病患之 SOAP 病歷並重設暫估 Trial Day 1（${inferredDay1}），請先確認實際試驗起始日。`
            : `Prior patient SOAP cleared automatically and provisional Trial Day 1 set to ${inferredDay1}. Please confirm actual Trial Day 1.`,
      };
    }

    case "SET_UPLOAD_NOTICE":
      return { ...state, uploadNotice: action.payload };
    case "SET_TRIAL_DAY1":
      return { ...state, trialDay1: action.payload };
    case "SET_CARRYOVER_MODE":
      return { ...state, carryoverMode: action.payload };
    case "SET_CLINICAL_NOTE":
      return { ...state, clinicalNote: action.payload };
    case "TOGGLE_SOAP_SANDBOX":
      return { ...state, allowSoapSandboxEdit: !state.allowSoapSandboxEdit };
    case "SET_PROTOCOL_CONFIG":
      return { ...state, protocolConfig: action.payload };
    case "PATCH_PROTOCOL":
      return { ...state, protocolConfig: { ...state.protocolConfig, ...action.payload } };

    case "TOGGLE_PREMED": {
      const up = action.payload.toUpperCase();
      const exists = state.protocolConfig.premed_ingredients.includes(up);
      return {
        ...state,
        protocolConfig: {
          ...state.protocolConfig,
          premed_ingredients: exists
            ? state.protocolConfig.premed_ingredients.filter((x) => x !== up)
            : [...state.protocolConfig.premed_ingredients, up],
        },
      };
    }

    case "ADD_CUSTOM_PREMED": {
      const cleaned = action.payload.trim().toUpperCase();
      if (!cleaned || state.protocolConfig.premed_ingredients.includes(cleaned)) return state;
      return {
        ...state,
        protocolConfig: {
          ...state.protocolConfig,
          premed_ingredients: [...state.protocolConfig.premed_ingredients, cleaned],
        },
      };
    }

    default:
      return state;
  }
}

export function usePatientWorkspaceReducer(
  lang: Lang,
  onResetReview: () => void,
  onRevokeApprovals: (reason: string) => void
) {
  const [state, dispatch] = useReducer(patientWorkspaceReducer, undefined, () => createInitialWorkspaceState());

  const syncedDiagnoses = useMemo(
    () => classifyDiagnosesByTrialDay1(state.diagnoses, state.trialDay1),
    [state.diagnoses, state.trialDay1]
  );

  const reconciliation: ReconciliationResult = useMemo(
    () =>
      reconcileOrdersTS(state.orders, state.trialDay1, state.carryoverMode, {
        adt_transfers: state.adtTransfers,
        emar_records: state.emarRecords,
        dispense_records: state.dispenseRecords,
        diagnoses_icd10: syncedDiagnoses,
        labs_vitals: state.labsVitals,
        procedures: state.procedures,
        allergies: state.allergies,
        protocol_config: state.protocolConfig,
      }),
    [
      state.orders,
      state.trialDay1,
      state.carryoverMode,
      state.adtTransfers,
      state.emarRecords,
      state.dispenseRecords,
      syncedDiagnoses,
      state.labsVitals,
      state.procedures,
      state.allergies,
      state.protocolConfig,
    ]
  );

  const loadLongitudinalCase = (lc: LongitudinalCase) => {
    dispatch({ type: "LOAD_CASE", payload: lc });
    onResetReview();
  };

  const loadSmartFhirPatient = (res: SmartFhirLoadedPatient) => {
    dispatch({ type: "LOAD_SMART_FHIR", payload: res });
    onResetReview();
  };

  const handleCsvFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const buf = reader.result as ArrayBuffer;
      let decoded = "";
      try {
        decoded = new TextDecoder("utf-8", { fatal: true }).decode(buf);
      } catch {
        decoded = new TextDecoder("big5").decode(buf);
      }
      const { orders: parsed, ordersBySubject, detectedFormat, totalRows, skippedRows } = parseOrdersCsv(decoded);
      const rawKeys = Object.keys(ordersBySubject);
      if (parsed.length === 0 || rawKeys.length === 0) {
        dispatch({
          type: "SET_UPLOAD_NOTICE",
          payload:
            lang === "zh"
              ? `無法自 ${file.name} 解析有效醫囑（請確認包含 drug_name_raw / start_date 或 starttime / drug 欄位，且非空白檔）。`
              : `No valid medication orders could be parsed from ${file.name}. Verify required columns (drug_name_raw, start_date or starttime, drug).`,
        });
        return;
      }
      const prefix = detectedFormat === "ehr-rx-export" ? "STUDY-EHR-ANON" : "STUDY-CSV-ANON";
      const subjects: CsvSubjectEntry[] = rawKeys.map((k, idx) => ({
        maskedCode: `${prefix}-${String(idx + 1).padStart(3, "0")}`,
        orders: ordersBySubject[k],
      }));
      dispatch({
        type: "LOAD_CSV_SUBJECT",
        payload: { subjects, subjectIdx: 0, fileName: file.name, detectedFormat, totalRows, skippedRows, lang },
      });
      onResetReview();
    };
    reader.readAsArrayBuffer(file);
  };

  const selectCsvSubject = (nextIdx: number) => {
    const chosen = state.csvSubjects[nextIdx];
    if (!chosen) return;
    dispatch({
      type: "LOAD_CSV_SUBJECT",
      payload: {
        subjects: state.csvSubjects,
        subjectIdx: nextIdx,
        fileName: state.csvFileName || "imported.csv",
        detectedFormat: state.csvDetectedFormat,
        totalRows: chosen.orders.length,
        skippedRows: 0,
        lang,
      },
    });
    onResetReview();
  };

  const handleProtocolFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        const pc = state.protocolConfig;
        dispatch({
          type: "SET_PROTOCOL_CONFIG",
          payload: {
            protocol_id: String(parsed.protocol_id || file.name.replace(/\.json$/i, "")),
            study_drug_keywords: Array.isArray(parsed.study_drug_keywords)
              ? parsed.study_drug_keywords.map(String)
              : pc.study_drug_keywords,
            premed_ingredients: Array.isArray(parsed.premed_ingredients)
              ? parsed.premed_ingredients.map((s: unknown) => String(s).toUpperCase())
              : [],
            require_same_day_as_ip:
              typeof parsed.require_same_day_as_ip === "boolean" ? parsed.require_same_day_as_ip : true,
            ctcae_version: parsed.ctcae_version ? String(parsed.ctcae_version) : pc.ctcae_version,
            exclude_index_disease_therapy:
              typeof parsed.exclude_index_disease_therapy === "boolean"
                ? parsed.exclude_index_disease_therapy
                : pc.exclude_index_disease_therapy,
            ctcae_min_ae_grade:
              parsed.ctcae_min_ae_grade === 1 || parsed.ctcae_min_ae_grade === 2
                ? parsed.ctcae_min_ae_grade
                : pc.ctcae_min_ae_grade,
            prohibited_ingredients: Array.isArray(parsed.prohibited_ingredients)
              ? parsed.prohibited_ingredients.map((s: unknown) => String(s).toUpperCase())
              : pc.prohibited_ingredients,
            prohibited_atc_prefixes: Array.isArray(parsed.prohibited_atc_prefixes)
              ? parsed.prohibited_atc_prefixes.map((s: unknown) => String(s).toUpperCase())
              : pc.prohibited_atc_prefixes,
          },
        });
        onRevokeApprovals(`Protocol JSON (${parsed.protocol_id || file.name}) imported`);
        dispatch({
          type: "SET_UPLOAD_NOTICE",
          payload:
            lang === "zh"
              ? `已載入自訂 Protocol 設定檔（${parsed.protocol_id || file.name}）。`
              : `Loaded custom Protocol config (${parsed.protocol_id || file.name}).`,
        });
      } catch {
        dispatch({
          type: "SET_UPLOAD_NOTICE",
          payload: lang === "zh" ? "Protocol JSON 格式解析失敗，請確認檔案格式。" : "Invalid Protocol JSON format.",
        });
      }
    };
    reader.readAsText(file);
  };

  return {
    state,
    syncedDiagnoses,
    reconciliation,
    loadLongitudinalCase,
    loadSmartFhirPatient,
    handleCsvFile,
    selectCsvSubject,
    handleProtocolFile,
    setTrialDay1: (val: string) => {
      dispatch({ type: "SET_TRIAL_DAY1", payload: val });
      onRevokeApprovals(`Trial Day 1 changed to ${val}`);
    },
    setCarryoverMode: (mode: "carryover" | "split") => {
      if (state.carryoverMode === mode) return;
      dispatch({ type: "SET_CARRYOVER_MODE", payload: mode });
      onRevokeApprovals(`Switched to ${mode} mode`);
    },
    setClinicalNote: (val: string) => {
      dispatch({ type: "SET_CLINICAL_NOTE", payload: val });
      onRevokeApprovals("SOAP sandbox text edited");
    },
    toggleSoapSandbox: () => dispatch({ type: "TOGGLE_SOAP_SANDBOX" }),
    togglePremedIngredient: (ing: string) => {
      dispatch({ type: "TOGGLE_PREMED", payload: ing });
      onRevokeApprovals(`Protocol Pre-med (${ing.toUpperCase()}) toggled`);
    },
    addCustomPremed: (raw: string) => {
      const cleaned = raw.trim().toUpperCase();
      if (!cleaned) return;
      dispatch({ type: "ADD_CUSTOM_PREMED", payload: cleaned });
      onRevokeApprovals(`Protocol Pre-med (${cleaned}) added`);
    },
    patchProtocol: (patch: Partial<TrialProtocolConfig>, reason: string) => {
      dispatch({ type: "PATCH_PROTOCOL", payload: patch });
      onRevokeApprovals(reason);
    },
  };
}
