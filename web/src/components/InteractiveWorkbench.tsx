import React, { useEffect, useMemo, useRef, useState } from "react";
import longitudinalCasesData from "../data/longitudinalCases.json";
import {
  completeSmartOAuthAndFetch,
  detectSmartUrlMode,
  initiateSmartEhrLaunch,
} from "../engine/smartFhirClient";
import {
  AdtTransfer,
  AllergyRecord,
  AnomalyType,
  DiagnosisIcd10,
  DispenseRecord,
  EdcTriageCategory,
  EmarRecord,
  LabVitalRecord,
  ProcedureRecord,
  RawOrderInput,
  SAMPLE_MIMIC_IV_CSV,
  SAMPLE_UPLOAD_CSV,
  TrialProtocolConfig,
  classifyDiagnosesByTrialDay1,
  downloadTextFile,
  parseDose,
  parseFrequency,
  parseOrdersCsv,
  parsePartialOrFullDate,
  reconcileOrdersTS,
} from "../engine/reconciler";
import {
  LOCAL_MODEL_METADATA,
  predictConMedContext,
  retrieveEvidenceSentences,
} from "../engine/localNlpModel";
import { Lang, TRANSLATIONS } from "../i18n/translations";
import { MedicationTimeline } from "./MedicationTimeline";

interface LongitudinalCase {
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

type EdcLinkageType = "AE" | "NCS" | "PENDING_PI" | "MH" | "PROPHYLAXIS";

interface HitlOverride {
  approved: boolean;
  cmdecod?: string;
  cmclascd?: string;
  cmdose?: string;
  cmdosfrq?: string;
  cmroute?: string;
  indication?: string;
  linkage?: EdcLinkageType;
  cmstdtc?: string;
  cmendtc?: string;
  cmongo?: "Y" | "N";
}

const NEUTRAL_EXTERNAL_PROTOCOL = (protocolId: string): TrialProtocolConfig => ({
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

interface AuditLogEntry {
  id: string;
  timestamp: string;
  edc_id: string;
  cmdecod: string;
  action: "APPROVE" | "UNAPPROVE" | "EDIT" | "TOGGLE_ONGOING";
  detail: string;
}

const LONGITUDINAL_CASES = longitudinalCasesData as LongitudinalCase[];

interface Props {
  lang: Lang;
}

function renderHighlightedText(text: string, terms: string[]): React.ReactNode {
  if (!terms || terms.length === 0) return text;
  const cleaned = terms
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length);
  if (cleaned.length === 0) return text;

  const patternParts = cleaned.map((t) => {
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return /^[\x00-\x7F]+$/.test(t) ? `\\b${esc}\\b` : esc;
  });

  const re = new RegExp(`(${patternParts.join("|")})`, "gi");
  const exactChecks = patternParts.map((p) => new RegExp(`^${p}$`, "i"));
  const parts = text.split(re);
  return parts.map((part, i) =>
    exactChecks.some((rx) => rx.test(part)) ? (
      <span key={i} className="font-semibold text-red-700 underline decoration-red-300 underline-offset-2">
        {part}
      </span>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

const COMMON_PREMED_CANDIDATES = [
  "ONDANSETRON",
  "DIPHENHYDRAMINE",
  "DEXAMETHASONE",
  "ACETAMINOPHEN",
  "FAMOTIDINE",
];

export const InteractiveWorkbench: React.FC<Props> = ({ lang }) => {
  const t = TRANSLATIONS[lang];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const protocolInputRef = useRef<HTMLInputElement | null>(null);

  const [activeCaseId, setActiveCaseId] = useState<string>(LONGITUDINAL_CASES[0].id);
  const [patientCode, setPatientCode] = useState<string>(LONGITUDINAL_CASES[0].patient_code);
  const [demographics, setDemographics] = useState<{ zh: string; en: string }>({
    zh: LONGITUDINAL_CASES[0].demographics_zh,
    en: LONGITUDINAL_CASES[0].demographics_en,
  });
  const [clinicalCourse, setClinicalCourse] = useState<{ zh: string; en: string }>({
    zh: LONGITUDINAL_CASES[0].clinical_course_zh,
    en: LONGITUDINAL_CASES[0].clinical_course_en,
  });
  const [externalSourceMeta, setExternalSourceMeta] = useState<{
    kind: "smart-fhir" | "csv";
    titleZh: string;
    titleEn: string;
    subtitleZh: string;
    subtitleEn: string;
  } | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  // Multi-source EHR tables & Protocol config state
  const [orders, setOrders] = useState<RawOrderInput[]>(LONGITUDINAL_CASES[0].orders);
  const [adtTransfers, setAdtTransfers] = useState<AdtTransfer[]>(LONGITUDINAL_CASES[0].adt_transfers);
  const [emarRecords, setEmarRecords] = useState<EmarRecord[]>(LONGITUDINAL_CASES[0].emar_records);
  const [dispenseRecords, setDispenseRecords] = useState<DispenseRecord[]>(
    LONGITUDINAL_CASES[0].dispense_records || []
  );
  const [diagnoses, setDiagnoses] = useState<DiagnosisIcd10[]>(LONGITUDINAL_CASES[0].diagnoses_icd10);
  const [labsVitals, setLabsVitals] = useState<LabVitalRecord[]>(LONGITUDINAL_CASES[0].labs_vitals);
  const [procedures, setProcedures] = useState<ProcedureRecord[]>(LONGITUDINAL_CASES[0].procedures || []);
  const [allergies, setAllergies] = useState<AllergyRecord[]>(LONGITUDINAL_CASES[0].allergies || []);
  const [clinicalNote, setClinicalNote] = useState<string>(LONGITUDINAL_CASES[0].clinical_note);
  const [trialDay1, setTrialDay1] = useState<string>(LONGITUDINAL_CASES[0].trial_day1);
  const [protocolConfig, setProtocolConfig] = useState<TrialProtocolConfig>(
    LONGITUDINAL_CASES[0].protocol_config
  );
  const [customPremedInput, setCustomPremedInput] = useState<string>("");

  // UI view controls
  const [ehrTab, setEhrTab] = useState<"cpoe" | "dispense" | "adt" | "emar" | "dx_labs" | "soap">("cpoe");
  const [selectedTriageBucket, setSelectedTriageBucket] = useState<EdcTriageCategory | "ALL">("ALL");
  const [timelineFilter, setTimelineFilter] = useState<
    "ALL" | "ANOMALIES" | "MH" | "AE" | "PROPHYLAXIS" | "PENDING_PI_CS_NCS"
  >("ALL");
  const [carryoverMode, setCarryoverMode] = useState<"carryover" | "split">("carryover");
  const [selectedAnomalyId, setSelectedAnomalyId] = useState<string | null>(null);
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});
  const [expandedXaiRowId, setExpandedXaiRowId] = useState<string | null>(null);

  const [overrides, setOverrides] = useState<Record<string, HitlOverride>>({});
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    cmdecod: string;
    cmclascd: string;
    cmdose: string;
    cmdosfrq: string;
    cmroute: string;
    indication: string;
    linkage: EdcLinkageType;
    cmstdtc: string;
    cmendtc: string;
  } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [allowSoapSandboxEdit, setAllowSoapSandboxEdit] = useState<boolean>(false);
  const [csvSubjects, setCsvSubjects] = useState<
    Array<{ maskedCode: string; orders: RawOrderInput[] }>
  >([]);
  const [activeCsvSubjectIdx, setActiveCsvSubjectIdx] = useState<number>(0);

  const [smartStatus, setSmartStatus] = useState<string | null>(null);
  const [smartError, setSmartError] = useState<string | null>(null);

  /** Revoke all prior CRN confirmations whenever global rules, Trial Day 1, mode, or SOAP note change.
   * P1-1 FIX: Count revoked approvals synchronously BEFORE React 18 batched state updates so Session Review Log ALWAYS logs UNAPPROVE! */
  const revokeAllApprovals = (reason: string) => {
    const revokedCount = Object.values(overrides).filter((v) => v.approved).length;
    if (revokedCount === 0) return;
    setOverrides((prev) => {
      const next: Record<string, HitlOverride> = {};
      for (const [k, v] of Object.entries(prev)) {
        next[k] = { ...v, approved: false };
      }
      return next;
    });
    setAuditLogs((prev) => [
      {
        id: `AUD-${prev.length + 1}`,
        timestamp: new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC",
        edc_id: "GLOBAL",
        cmdecod: "ALL",
        action: "UNAPPROVE",
        detail: `${reason} — 自動撤銷先前 ${revokedCount} 筆確認狀態，須重新覆核`,
      },
      ...prev,
    ]);
  };

  // Automatic SMART on FHIR R4 EHR Launch & OAuth2 PKCE Callback handler
  useEffect(() => {
    const mode = detectSmartUrlMode();
    if (mode === "launch") {
      setSmartStatus(
        lang === "zh"
          ? "偵測到 SMART on FHIR EHR Launch，正在向授權伺服器進行 OAuth 2.0 PKCE 驗證..."
          : "SMART on FHIR EHR Launch detected — redirecting for OAuth 2.0 PKCE authorization..."
      );
      initiateSmartEhrLaunch().catch((err) => {
        setSmartStatus(null);
        setSmartError(String(err?.message || err));
      });
    } else if (mode === "callback") {
      setSmartStatus(
        lang === "zh"
          ? "OAuth 2.0 授權成功，正在從實機 FHIR R4 伺服器拉取 Patient / MedicationRequest / MedicationAdministration / Encounter / Condition / Observation..."
          : "OAuth 2.0 authorized — fetching live FHIR R4 Patient, MedicationRequest, MedicationAdministration, Encounter, Condition & Observation..."
      );
      completeSmartOAuthAndFetch()
        .then((res) => {
          setActiveCaseId("live-smart-fhir");
          setPatientCode(res.maskedSubjectCode);
          setDemographics({ zh: res.demographicsZh, en: res.demographicsEn });
          setClinicalCourse({ zh: res.clinicalCourseZh, en: res.clinicalCourseEn });
          setCsvSubjects([]);
          setExternalSourceMeta({
            kind: "smart-fhir",
            titleZh: `SMART on FHIR R4 沙盒實機連線受試者（已去識別化：${res.maskedSubjectCode}）`,
            titleEn: `Live SMART on FHIR R4 Sandbox Subject (Masked: ${res.maskedSubjectCode})`,
            subtitleZh: `來源伺服器 ${res.iss} ｜ 已拉取 ${res.rawCounts.medicationRequests} 筆醫囑、${res.rawCounts.medicationAdministrations} 筆給藥 (eMAR)、${res.rawCounts.dispenses} 筆藥局調劑、${res.rawCounts.encounters} 筆就醫動態、${res.rawCounts.conditions} 筆診斷、${res.rawCounts.observations} 筆檢驗、${res.rawCounts.procedures} 筆處置與 ${res.rawCounts.allergies} 筆過敏史`,
            subtitleEn: `Source ${res.iss} | Fetched ${res.rawCounts.medicationRequests} MedicationRequests, ${res.rawCounts.medicationAdministrations} Administrations (eMAR), ${res.rawCounts.dispenses} Dispenses, ${res.rawCounts.encounters} Encounters, ${res.rawCounts.conditions} Conditions, ${res.rawCounts.observations} Observations, ${res.rawCounts.procedures} Procedures, ${res.rawCounts.allergies} Allergies`,
          });
          setOrders(res.orders);
          setAdtTransfers(res.adtTransfers);
          setEmarRecords(res.emarRecords);
          setDispenseRecords(res.dispenseRecords);
          setDiagnoses(res.diagnoses);
          setLabsVitals(res.labsVitals);
          setProcedures(res.procedures);
          setAllergies(res.allergies);
          setClinicalNote(res.clinicalNote);
          setAllowSoapSandboxEdit(false);
          setTrialDay1(res.trialDay1);
          // Reset protocolConfig so prior demo study ID / Pre-med rules never contaminate live FHIR patient!
          setProtocolConfig(NEUTRAL_EXTERNAL_PROTOCOL("SMART-FHIR-2026"));
          setOverrides({});
          setSelectedAnomalyId(null);
          setAuditLogs([]);
          setSmartStatus(null);
          setUploadNotice(null);
          document.getElementById("workbench")?.scrollIntoView({ behavior: "smooth" });
        })
        .catch((err) => {
          setSmartStatus(null);
          setSmartError(String(err?.message || err));
        });
    }
  }, []);

  const loadLongitudinalCase = (lc: LongitudinalCase) => {
    setActiveCaseId(lc.id);
    setPatientCode(lc.patient_code);
    setDemographics({ zh: lc.demographics_zh, en: lc.demographics_en });
    setClinicalCourse({ zh: lc.clinical_course_zh, en: lc.clinical_course_en });
    setExternalSourceMeta(null);
    setCsvSubjects([]);
    setUploadNotice(null);
    setOrders(lc.orders);
    setAdtTransfers(lc.adt_transfers);
    setEmarRecords(lc.emar_records);
    setDispenseRecords(lc.dispense_records || []);
    setDiagnoses(lc.diagnoses_icd10);
    setLabsVitals(lc.labs_vitals);
    setProcedures(lc.procedures || []);
    setAllergies(lc.allergies || []);
    setClinicalNote(lc.clinical_note);
    setAllowSoapSandboxEdit(false);
    setTrialDay1(lc.trial_day1);
    setProtocolConfig(lc.protocol_config);
    setSelectedAnomalyId(null);
    setOverrides({});
    setEditingRowId(null);
    setExpandedXaiRowId(null);
    setAuditLogs([]);
  };

  const applyCsvSubject = (
    subjEntry: { maskedCode: string; orders: RawOrderInput[] },
    fileName: string,
    detectedFormat: "mimic-iv-3.1" | "standard",
    totalRows: number,
    skippedRows: number,
    totalSubjects: number
  ) => {
    const parsed = subjEntry.orders;
    const sortedDates = parsed.map((o) => o.start_date).filter(Boolean).sort();
    const spanText =
      sortedDates.length > 0
        ? `${sortedDates[0]} ~ ${sortedDates[sortedDates.length - 1]}`
        : "-";
    // Reset Trial Day 1 to uploaded subject's own timeline midpoint (never carry over previous patient's Trial Day 1!)
    const inferredDay1 =
      sortedDates.length > 0
        ? sortedDates[Math.floor(sortedDates.length * 0.5)].slice(0, 10)
        : new Date().toISOString().slice(0, 10);

    setActiveCaseId("custom-csv");
    setPatientCode(subjEntry.maskedCode);
    setDemographics({
      zh: `自訂匯入檔案（${detectedFormat === "mimic-iv-3.1" ? "MIMIC-IV v3.1 格式" : "標準 CSV"} · 已去識別化隔離）`,
      en: `Custom Imported File (${detectedFormat === "mimic-iv-3.1" ? "MIMIC-IV v3.1 Schema" : "Standard CSV"} · Masked & Isolated)`,
    });
    setClinicalCourse({
      zh: `本資料為本地端瀏覽器匯入之 ${fileName}（全程不上傳伺服器），本受試者共解析 ${parsed.length} 筆醫囑（處方時間範圍 ${spanText}；已自動清空前一位受試者之 SOAP 病歷以杜絕跨病患資料污染）。因單一 CSV 未附帶診斷／檢驗表，試驗日後新增用藥將標記為「待 PI 判定」，請先核對並設定正確之 Trial Day 1。`,
      en: `Client-side imported CSV (${fileName}; zero server upload) containing ${parsed.length} orders for this isolated subject (${spanText}). Prior patient SOAP notes were cleared automatically to prevent cross-patient contamination. Please confirm Trial Day 1 before reviewing Stage 4.`,
    });
    setExternalSourceMeta({
      kind: "csv",
      titleZh: `本地端 CSV 匯入檔案：${fileName}`,
      titleEn: `Local CSV Import: ${fileName}`,
      subtitleZh: `${detectedFormat === "mimic-iv-3.1" ? "MIMIC-IV v3.1 格式" : "標準醫囑 CSV"} ｜ 本受試者 ${parsed.length} 筆（全檔 ${totalRows} 列${skippedRows > 0 ? `，已濾除 ${skippedRows} 列無效／BASE 稀釋液` : ""}；全程瀏覽器離線運算）`,
      subtitleEn: `${detectedFormat === "mimic-iv-3.1" ? "MIMIC-IV v3.1 Schema" : "Standard CSV"} | ${parsed.length} orders for subject (${totalRows} total rows${skippedRows > 0 ? `, ${skippedRows} BASE/invalid skipped` : ""}; 100% offline)`,
    });
    setOrders(parsed);
    setAdtTransfers([]);
    setEmarRecords([]);
    setDispenseRecords([]);
    setDiagnoses([]);
    setLabsVitals([]);
    setProcedures([]);
    setAllergies([]);
    // CRITICAL P0 FIX: ALWAYS clear previous patient's SOAP clinical note, sandbox flag & protocolConfig!
    setClinicalNote("");
    setAllowSoapSandboxEdit(false);
    setProtocolConfig(
      NEUTRAL_EXTERNAL_PROTOCOL(detectedFormat === "mimic-iv-3.1" ? "MIMIC-IV-CSV" : "CUSTOM-CSV-2026")
    );
    setTrialDay1(/^\d{4}-\d{2}-\d{2}$/.test(inferredDay1) ? inferredDay1 : "");
    setOverrides({});
    setEditingRowId(null);
    setExpandedXaiRowId(null);
    setSelectedAnomalyId(null);
    setAuditLogs([]);
    setUploadNotice(
      totalSubjects > 1
        ? lang === "zh"
          ? `偵測到 ${totalSubjects} 位受試者，已強制單一受試者隔離顯示（杜絕跨病患混檔）；可於上方下拉選單切換檢視不同去識別化受試者，並請確認 Trial Day 1。`
          : `${totalSubjects} distinct subjects detected — strictly isolated to one subject at a time (use selector above to switch). Please verify Trial Day 1.`
        : lang === "zh"
        ? `已自動清空前一位病患之 SOAP 病歷並重設暫估 Trial Day 1（${inferredDay1}），請先確認實際試驗起始日。`
        : `Prior patient SOAP cleared automatically and provisional Trial Day 1 set to ${inferredDay1}. Please confirm actual Trial Day 1.`
    );
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const buf = reader.result as ArrayBuffer;
      let decoded = "";
      try {
        decoded = new TextDecoder("utf-8", { fatal: true }).decode(buf);
      } catch {
        // Automatic Big5 / CP950 fallback for Taiwan hospital Excel CSV exports
        decoded = new TextDecoder("big5").decode(buf);
      }
      const { orders: parsed, ordersBySubject, detectedFormat, totalRows, skippedRows } =
        parseOrdersCsv(decoded);
      const rawKeys = Object.keys(ordersBySubject);
      if (parsed.length === 0 || rawKeys.length === 0) {
        setUploadNotice(
          lang === "zh"
            ? `無法自 ${file.name} 解析有效醫囑（請確認包含 drug / start_date 或 MIMIC-IV starttime / drug 欄位，且非空白檔）。`
            : `No valid medication orders could be parsed from ${file.name}. Verify required columns (drug, start_date or MIMIC-IV starttime, drug).`
        );
        return;
      }
      const prefix = detectedFormat === "mimic-iv-3.1" ? "STUDY-MIMIC-ANON" : "STUDY-CSV-ANON";
      const subjectsList = rawKeys.map((k, idx) => ({
        maskedCode: `${prefix}-${String(idx + 1).padStart(3, "0")}`,
        orders: ordersBySubject[k],
      }));
      setCsvSubjects(subjectsList);
      setActiveCsvSubjectIdx(0);
      applyCsvSubject(
        subjectsList[0],
        file.name,
        detectedFormat,
        totalRows,
        skippedRows,
        subjectsList.length
      );
    };
    reader.readAsArrayBuffer(file);
    e.target.value = "";
  };

  const handleProtocolUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        setProtocolConfig({
          protocol_id: String(parsed.protocol_id || file.name.replace(/\.json$/i, "")),
          study_drug_keywords: Array.isArray(parsed.study_drug_keywords)
            ? parsed.study_drug_keywords.map(String)
            : protocolConfig.study_drug_keywords,
          premed_ingredients: Array.isArray(parsed.premed_ingredients)
            ? parsed.premed_ingredients.map((s: unknown) => String(s).toUpperCase())
            : [],
          require_same_day_as_ip:
            typeof parsed.require_same_day_as_ip === "boolean"
              ? parsed.require_same_day_as_ip
              : true,
          ctcae_version: parsed.ctcae_version ? String(parsed.ctcae_version) : protocolConfig.ctcae_version,
          exclude_index_disease_therapy:
            typeof parsed.exclude_index_disease_therapy === "boolean"
              ? parsed.exclude_index_disease_therapy
              : protocolConfig.exclude_index_disease_therapy,
          ctcae_min_ae_grade:
            parsed.ctcae_min_ae_grade === 1 || parsed.ctcae_min_ae_grade === 2
              ? parsed.ctcae_min_ae_grade
              : protocolConfig.ctcae_min_ae_grade,
          prohibited_ingredients: Array.isArray(parsed.prohibited_ingredients)
            ? parsed.prohibited_ingredients.map((s: unknown) => String(s).toUpperCase())
            : protocolConfig.prohibited_ingredients,
          prohibited_atc_prefixes: Array.isArray(parsed.prohibited_atc_prefixes)
            ? parsed.prohibited_atc_prefixes.map((s: unknown) => String(s).toUpperCase())
            : protocolConfig.prohibited_atc_prefixes,
        });
        revokeAllApprovals(`Protocol JSON (${parsed.protocol_id || file.name}) imported`);
        setUploadNotice(
          lang === "zh"
            ? `已載入自訂 Protocol 設定檔（${parsed.protocol_id || file.name}）。`
            : `Loaded custom Protocol config (${parsed.protocol_id || file.name}).`
        );
      } catch {
        setUploadNotice(
          lang === "zh" ? "Protocol JSON 格式解析失敗，請確認檔案格式。" : "Invalid Protocol JSON format."
        );
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const togglePremedIngredient = (ingredient: string) => {
    const up = ingredient.toUpperCase();
    setProtocolConfig((prev) => {
      const exists = prev.premed_ingredients.includes(up);
      return {
        ...prev,
        premed_ingredients: exists
          ? prev.premed_ingredients.filter((x) => x !== up)
          : [...prev.premed_ingredients, up],
      };
    });
    revokeAllApprovals(`Protocol Pre-med (${up}) toggled`);
  };

  const addCustomPremed = () => {
    const cleaned = customPremedInput.trim().toUpperCase();
    if (!cleaned) return;
    setProtocolConfig((prev) => ({
      ...prev,
      premed_ingredients: prev.premed_ingredients.includes(cleaned)
        ? prev.premed_ingredients
        : [...prev.premed_ingredients, cleaned],
    }));
    revokeAllApprovals(`Protocol Pre-med (${cleaned}) added`);
    setCustomPremedInput("");
  };

  // Always synchronize Condition status (INDEX_DISEASE / CHRONIC_MH / NEW_AE) against active trialDay1
  // so Stage 1 Diagnoses table and Stage 2/4 Medication triage NEVER contradict each other
  const syncedDiagnoses = useMemo(
    () => classifyDiagnosesByTrialDay1(diagnoses, trialDay1),
    [diagnoses, trialDay1]
  );

  const reconciliation = useMemo(
    () =>
      reconcileOrdersTS(orders, trialDay1, carryoverMode, {
        adt_transfers: adtTransfers,
        emar_records: emarRecords,
        dispense_records: dispenseRecords,
        diagnoses_icd10: syncedDiagnoses,
        labs_vitals: labsVitals,
        procedures,
        allergies,
        protocol_config: protocolConfig,
      }),
    [
      orders,
      trialDay1,
      carryoverMode,
      adtTransfers,
      emarRecords,
      dispenseRecords,
      syncedDiagnoses,
      labsVitals,
      procedures,
      allergies,
      protocolConfig,
    ]
  );

  // Filtered orders for Stage 2 Triage inspection
  const visibleTriagedOrders = useMemo(() => {
    if (selectedTriageBucket === "ALL") return reconciliation.all_triaged_orders;
    return reconciliation.all_triaged_orders.filter((o) => o.triage_category === selectedTriageBucket);
  }, [reconciliation.all_triaged_orders, selectedTriageBucket]);

  // Filtered orders for Stage 3 Timeline
  const timelineOrders = useMemo(() => {
    if (timelineFilter === "ALL") return reconciliation.normalized_orders;
    if (timelineFilter === "ANOMALIES") {
      const anomDrugs = new Set(reconciliation.anomalies.map((a) => a.cmdecod));
      return reconciliation.normalized_orders.filter((o) => anomDrugs.has(o.cmdecod));
    }
    return reconciliation.normalized_orders.filter((o) => o.triage_category === timelineFilter);
  }, [reconciliation.normalized_orders, reconciliation.anomalies, timelineFilter]);

  const enrichedEdcRows = useMemo(() => {
    return reconciliation.edc_proposals.map((row) => {
      const linkedAnom = reconciliation.anomalies.find((a) => row.anomaly_ids.includes(a.anomaly_id));
      const nlp = predictConMedContext(
        clinicalNote,
        row.cmtrt,
        row.cmdecod,
        row.prior_to_trial_day1,
        linkedAnom?.type,
        row.structured_indication_hint || row.default_indication,
        [row.cmstdtc]
      );
      // Key overrides by stable immutable row_key (sorted source_order_ids) — prevents mode-switch cross-drug corruption!
      const ov = overrides[row.row_key];

      // Fuse structured EHR triage (ICD-10 / Labs / Protocol) with ICH-GCP triage
      const fusedLinkage: EdcLinkageType =
        row.triage_category === "PROPHYLAXIS"
          ? "PROPHYLAXIS"
          : row.triage_category === "MH"
          ? "MH"
          : row.triage_category === "AE"
          ? "AE"
          : row.triage_category === "PENDING_PI_CS_NCS"
          ? "PENDING_PI"
          : nlp.linkage;

      // Prefer verified structured ICD-10 / Protocol indication; never silently claim dictionary defaults as chart-verified!
      const fusedIndication =
        row.structured_indication_hint ||
        (nlp.indicationConfidence >= 0.45
          ? nlp.indication
          : lang === "zh"
          ? "待補病歷適應症（請核對原始病歷）"
          : "Indication Not Documented (Verify Chart)");

      return {
        ...row,
        aiIndication: fusedIndication,
        aiIndicationConf: nlp.indicationConfidence,
        indicationTopFeatures: nlp.indicationTopFeatures,
        aiLinkage: fusedLinkage,
        aiLinkageConf: nlp.linkageConfidence,
        linkageProbs: nlp.linkageProbs,
        linkageTopFeatures: nlp.linkageTopFeatures,
        linkageIntercept: nlp.linkageIntercept,
        linkageWinningLogit: nlp.linkageWinningLogit,
        evidenceSentence: nlp.evidenceSentence,
        finalCmdecod: ov?.cmdecod ?? row.cmdecod,
        finalAtc: ov?.cmclascd ?? row.cmclascd,
        finalDose: ov?.cmdose ?? row.cmdose,
        finalFreq: ov?.cmdosfrq ?? row.cmdosfrq,
        finalRoute: ov?.cmroute ?? row.cmroute,
        finalIndication: ov?.indication ?? fusedIndication,
        finalLinkage: ov?.linkage ?? fusedLinkage,
        finalStart: ov?.cmstdtc ?? row.cmstdtc,
        finalEnd: ov?.cmendtc ?? row.cmendtc,
        finalOngoing: ov?.cmongo ?? row.cmongo,
        approved: ov?.approved ?? false,
      };
    });
  }, [reconciliation, clinicalNote, overrides, lang]);

  // Pre-compute date-anchored objective SOAP note matches per anomaly
  const anomalyEvidenceMap = useMemo(() => {
    const map = new Map<string, Array<{ text: string; matchedTerms: string[] }>>();
    for (const anm of reconciliation.anomalies) {
      const matchingOrders = reconciliation.normalized_orders.filter((o) =>
        anm.order_ids.includes(o.order_id)
      );
      const anchorDates = matchingOrders.map((o) => o.start_date);
      const indTerms = matchingOrders.map((o) => o.default_indication);
      const ranked = retrieveEvidenceSentences(
        clinicalNote,
        [anm.cmdecod, ...anm.cmtrt_pair, ...indTerms],
        anm.type,
        anchorDates
      );
      const top = ranked
        .filter((r) => r.score >= 3.0)
        .slice(0, 1)
        .map((r) => ({ text: r.text, matchedTerms: r.matchedTerms }));
      map.set(anm.anomaly_id, top);
    }
    return map;
  }, [clinicalNote, reconciliation.anomalies, reconciliation.normalized_orders]);

  const addAudit = (
    edc_id: string,
    cmdecod: string,
    action: AuditLogEntry["action"],
    detail: string
  ) => {
    setAuditLogs((prev) => [
      {
        id: `AUD-${prev.length + 1}`,
        timestamp: new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC",
        edc_id,
        cmdecod,
        action,
        detail,
      },
      ...prev,
    ]);
  };

  const handleApprove = (row: (typeof enrichedEdcRows)[number]) => {
    const nextApproved = !row.approved;
    setOverrides((prev) => ({
      ...prev,
      [row.row_key]: { ...(prev[row.row_key] || {}), approved: nextApproved },
    }));
    addAudit(
      row.edc_id,
      row.cmdecod,
      nextApproved ? "APPROVE" : "UNAPPROVE",
      nextApproved
        ? `CRN Draft Confirmed: ${row.cmtrt} -> ${row.cmdecod} (${row.finalStart}~${row.finalOngoing === "Y" ? "ONGOING" : row.finalEnd}, ${row.finalIndication} [${row.finalLinkage}])`
        : lang === "zh"
        ? "取消確認，狀態退回 Pending"
        : "Approval reverted to Pending"
    );
  };

  const handleToggleOngoing = (row: (typeof enrichedEdcRows)[number]) => {
    const nextVal: "Y" | "N" = row.finalOngoing === "Y" ? "N" : "Y";
    const wasApproved = row.approved;
    setOverrides((prev) => ({
      ...prev,
      [row.row_key]: {
        ...(prev[row.row_key] || {}),
        // Automatically revoke approval on any modification (21 CFR Part 11 §11.70 principle)
        approved: false,
        cmongo: nextVal,
        cmendtc: nextVal === "Y" ? "" : prev[row.row_key]?.cmendtc || row.cmendtc,
      },
    }));
    addAudit(
      row.edc_id,
      row.cmdecod,
      "TOGGLE_ONGOING",
      `CMENRTPT/ONGOING: ${row.finalOngoing} -> ${nextVal}${wasApproved ? " (修改後自動撤銷確認，須重新覆核)" : ""}`
    );
  };

  const startEdit = (row: (typeof enrichedEdcRows)[number]) => {
    setEditingRowId(row.row_key);
    setEditError(null);
    setEditDraft({
      cmdecod: row.finalCmdecod,
      cmclascd: row.finalAtc,
      cmdose: row.finalDose,
      cmdosfrq: row.finalFreq,
      cmroute: row.finalRoute,
      indication: row.finalIndication,
      linkage: row.finalLinkage,
      cmstdtc: row.finalStart,
      cmendtc: row.finalOngoing === "Y" ? "" : row.finalEnd,
    });
  };

  const cancelEdit = () => {
    setEditingRowId(null);
    setEditDraft(null);
    setEditError(null);
  };

  const saveEdit = (row: (typeof enrichedEdcRows)[number]) => {
    if (!editDraft) return;
    // Validate & normalize ISO-8601 full/partial dates (converts legacy YYYY-UNK-UNK -> valid SDTM truncated ISO YYYY)
    const parsedStart = parsePartialOrFullDate(editDraft.cmstdtc);
    if (Number.isNaN(parsedStart.anchorDt.getTime())) {
      setEditError(
        lang === "zh"
          ? "起始日格式無效，請輸入合法 ISO-8601 日期（YYYY-MM-DD、YYYY-MM 或 YYYY）。"
          : "Invalid start date. Use valid ISO-8601 (YYYY-MM-DD, YYYY-MM, or YYYY)."
      );
      return;
    }
    let normalizedEnd = "";
    if (row.finalOngoing !== "Y" && editDraft.cmendtc.trim()) {
      const parsedEnd = parsePartialOrFullDate(editDraft.cmendtc);
      if (Number.isNaN(parsedEnd.anchorDt.getTime())) {
        setEditError(
          lang === "zh"
            ? "結束日格式無效，請輸入合法 ISO-8601 日期（YYYY-MM-DD、YYYY-MM 或 YYYY）。"
            : "Invalid end date. Use valid ISO-8601 (YYYY-MM-DD, YYYY-MM, or YYYY)."
        );
        return;
      }
      if (!parsedStart.isPartial && !parsedEnd.isPartial && parsedEnd.anchorDt.getTime() < parsedStart.anchorDt.getTime()) {
        setEditError(
          lang === "zh"
            ? "結束日（CMENDTC）不可早於起始日（CMSTDTC）。"
            : "End date (CMENDTC) cannot precede start date (CMSTDTC)."
        );
        return;
      }
      normalizedEnd = parsedEnd.isoDisplay;
    }

    const diffs: string[] = [];
    const nextDecod = editDraft.cmdecod.trim().toUpperCase() || row.finalCmdecod;
    const nextAtc = editDraft.cmclascd.trim().toUpperCase();
    const nextDose = editDraft.cmdose.trim() || row.finalDose;
    const nextFreq = editDraft.cmdosfrq.trim().toUpperCase() || row.finalFreq;
    const nextRoute = editDraft.cmroute.trim().toUpperCase();
    const nextInd = editDraft.indication.trim() || row.finalIndication;
    const nextStart = parsedStart.isoDisplay;
    const nextEnd = row.finalOngoing === "Y" ? "" : normalizedEnd;

    if (nextDecod !== row.finalCmdecod) diffs.push(`CMDECOD: ${row.finalCmdecod} -> ${nextDecod}`);
    if (nextAtc !== row.finalAtc) diffs.push(`CMCLASCD: ${row.finalAtc} -> ${nextAtc}`);
    if (nextDose !== row.finalDose) diffs.push(`CMDOSE: ${row.finalDose} -> ${nextDose}`);
    if (nextFreq !== row.finalFreq) diffs.push(`CMDOSFRQ: ${row.finalFreq} -> ${nextFreq}`);
    if (nextRoute !== row.finalRoute) diffs.push(`CMROUTE: ${row.finalRoute} -> ${nextRoute}`);
    if (nextInd !== row.finalIndication) diffs.push(`CMINDC: "${row.finalIndication}" -> "${nextInd}"`);
    if (editDraft.linkage !== row.finalLinkage) diffs.push(`LINK: ${row.finalLinkage} -> ${editDraft.linkage}`);
    if (nextStart !== row.finalStart) diffs.push(`CMSTDTC: ${row.finalStart} -> ${nextStart}`);
    if (row.finalOngoing !== "Y" && nextEnd !== row.finalEnd) diffs.push(`CMENDTC: ${row.finalEnd} -> ${nextEnd}`);

    if (diffs.length > 0) {
      const wasApproved = row.approved;
      setOverrides((prev) => ({
        ...prev,
        [row.row_key]: {
          ...(prev[row.row_key] || {}),
          approved: false,
          cmdecod: nextDecod,
          cmclascd: nextAtc,
          cmdose: nextDose,
          cmdosfrq: nextFreq,
          cmroute: nextRoute,
          indication: nextInd,
          linkage: editDraft.linkage,
          cmstdtc: nextStart,
          cmendtc: nextEnd,
        },
      }));
      addAudit(
        row.edc_id,
        nextDecod,
        "EDIT",
        `${diffs.join("; ")}${wasApproved ? " [修改後已自動撤銷確認，須重新覆核]" : ""}`
      );
    }

    setEditError(null);
    setEditingRowId(null);
    setEditDraft(null);
  };

  const csvCell = (val: string | number | null | undefined): string => {
    const raw = val === null || val === undefined ? "" : String(val);
    // Neutralize Excel/CSV formula injection (=, +, -, @, \t, \r) per CRA security audit
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const toCdiscRoute = (r: string): string => {
    const up = (r || "").trim().toUpperCase();
    // P1 FIX: MIMIC-IV 'PO/NG' means oral-or-NG (predominantly oral); ONLY explicit 'NG' maps to NASOGASTRIC!
    if (up === "PO" || up === "ORAL" || up === "PO/NG" || up === "BY MOUTH") return "ORAL";
    if (up === "NG" || up === "NASOGASTRIC") return "NASOGASTRIC";
    if (up === "IV" || up === "IV DRIP" || up === "IVPB" || up === "IV PUSH" || up === "INTRAVENOUS") return "INTRAVENOUS";
    if (up === "IM" || up === "INTRAMUSCULAR") return "INTRAMUSCULAR";
    if (up === "SC" || up === "SQ" || up === "SUBQ" || up === "SUBCUTANEOUS") return "SUBCUTANEOUS";
    if (up === "INH" || up === "IH" || up === "NEB" || up === "INHALATION") return "RESPIRATORY (INHALATION)";
    if (up === "TOP" || up === "TP" || up === "TOPICAL") return "TOPICAL";
    if (up === "OPHTH" || up === "EYE" || up === "OPHTHALMIC") return "OPHTHALMIC";
    if (up === "SL" || up === "SUBLINGUAL") return "SUBLINGUAL";
    if (up === "PR" || up === "RECTAL") return "RECTAL";
    if (up === "TD" || up === "PATCH" || up === "TRANSDERMAL") return "TRANSDERMAL";
    if (up === "NASAL" || up === "IN") return "NASAL";
    return up;
  };

  const toCdiscFreq = (f: string): string => {
    const pf = parseFrequency(f);
    if (pf.is_stat || pf.base_code === "STAT") return "ONCE";
    if (pf.base_code === "HS") return "QHS";
    if (pf.base_code === "QDAY" || pf.base_code === "DAILY" || pf.base_code === "OD") return "QD";
    if (pf.base_code && pf.base_code !== "UNKNOWN") return pf.base_code;
    return pf.is_prn ? "PRN" : "";
  };

  const sanitizeCmindcForExport = (ind: string): string => {
    const s = (ind || "").trim();
    if (/待補病歷適應症|Indication Not Documented|Unspecified — Review Chart|Negated \/ Unspecified/i.test(s)) {
      return "";
    }
    return s.replace(/\s*\((?:MH|AE)\)\s*$/i, "").trim();
  };

  const exportEdcCsv = () => {
    // Pharmaverse CDISC SDTM IG v3.4 CM core columns + CMLINK_CAT (CRN AE/MH triage provenance)
    const header =
      "STUDYID,DOMAIN,USUBJID,CMSEQ,CMTRT,CMDECOD,CMCLASCD,CMCLAS,CMDOSE,CMDOSU,CMDOSTXT,CMDOSFRQ,CMROUTE,CMINDC,CMLINK_CAT,CMSTDTC,CMENDTC,CMENRTPT,CMENTPT";
    // Anchor CMENTPT strictly to valid YYYY-MM-DD dates across all EHR tables & edited rows (immune to partial/UNK strings!)
    const validIsoDates = [
      ...orders.map((o) => o.start_date),
      ...enrichedEdcRows.flatMap((r) => [r.finalStart, r.finalEnd]),
      ...adtTransfers.flatMap((ev) => [ev.in_time.slice(0, 10), (ev.out_time || "").slice(0, 10)]),
      ...labsVitals.map((lv) => lv.date.slice(0, 10)),
    ].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    const clinicalCutoff =
      validIsoDates.length > 0
        ? validIsoDates.sort()[validIsoDates.length - 1]
        : new Date().toISOString().slice(0, 10);

    const CT_UNITS = new Set(["mg", "g", "ug", "mL", "L", "IU", "mEq", "mmol", "%"]);
    const mapUnitCt = (u: string): string => {
      const low = (u || "").trim().toLowerCase();
      if (low === "mg") return "mg";
      if (low === "g" || low === "gm") return "g";
      if (low === "mcg" || low === "ug" || low === "µg" || low === "μg") return "ug";
      if (low === "ml") return "mL";
      if (low === "l") return "L";
      if (low === "iu") return "IU";
      if (low === "meq") return "mEq";
      if (low === "mmol") return "mmol";
      if (low === "%") return "%";
      return "";
    };

    const lines = enrichedEdcRows.map((r, i) => {
      const pd = parseDose(r.finalDose);
      const ctUnit = !pd.isRangeOrCombo ? mapUnitCt(pd.origUnit) : "";
      const hasNumericCt = Boolean(!pd.isRangeOrCombo && pd.origValue !== null && ctUnit && CT_UNITS.has(ctUnit));
      const cleanAtc = r.finalAtc && r.finalAtc !== "UNMAPPED" ? r.finalAtc : "";
      return [
        csvCell(protocolConfig.protocol_id || "STUDY-DEMO"),
        csvCell("CM"),
        csvCell(patientCode),
        i + 1,
        csvCell(r.cmtrt),
        csvCell(r.finalCmdecod),
        csvCell(cleanAtc),
        csvCell(r.cmclas),
        // Strict SDTM IG v3.4 mutual exclusivity: populate CMDOSE+CMDOSU OR CMDOSTXT, NEVER both!
        hasNumericCt ? pd.origValue : "",
        csvCell(hasNumericCt ? ctUnit : ""),
        csvCell(hasNumericCt ? "" : r.finalDose),
        csvCell(toCdiscFreq(r.finalFreq)),
        csvCell(toCdiscRoute(r.finalRoute)),
        csvCell(sanitizeCmindcForExport(r.finalIndication)),
        csvCell(r.finalLinkage),
        csvCell(r.finalStart),
        csvCell(r.finalOngoing === "Y" ? "" : r.finalEnd),
        csvCell(r.finalOngoing === "Y" ? "ONGOING" : ""),
        csvCell(r.finalOngoing === "Y" ? clinicalCutoff : ""),
      ].join(",");
    });
    downloadTextFile(`${patientCode}_CDISC_SDTM_CM.csv`, [header, ...lines].join("\n"), "text/csv;charset=utf-8");
  };

  const exportDrugMapCsv = () => {
    const header = "ORDER_ID,EDC_TRIAGE,ORIGINAL_HOSPITAL_NAME_CMTRT,STANDARDIZED_GENERIC_CMDECOD,WHO_ATC_CODE,CARE_SETTING";
    const lines = reconciliation.all_triaged_orders.map((o) =>
      [
        csvCell(o.order_id),
        csvCell(o.triage_category),
        csvCell(o.cmtrt),
        csvCell(o.cmdecod),
        csvCell(o.atc_code === "UNMAPPED" ? "" : o.atc_code),
        csvCell(o.care_setting),
      ].join(",")
    );
    downloadTextFile(`${patientCode}_Drug_Standardization_Map.csv`, [header, ...lines].join("\n"), "text/csv;charset=utf-8");
  };

  const exportFhirJson = () => {
    const fhirBundle = {
      resourceType: "Bundle",
      type: "collection",
      timestamp: new Date().toISOString(),
      entry: enrichedEdcRows.map((r) => {
        const cleanInd = sanitizeCmindcForExport(r.finalIndication);
        const coding =
          r.finalAtc && r.finalAtc !== "UNMAPPED"
            ? [{ system: "http://www.whocc.no/atc", code: r.finalAtc, display: r.finalCmdecod }]
            : [];
        return {
          resource: {
            resourceType: "MedicationStatement",
            id: r.edc_id,
            status: r.finalOngoing === "Y" ? "active" : "completed",
            subject: { display: patientCode },
            medicationCodeableConcept: {
              text: r.cmtrt,
              ...(coding.length > 0 ? { coding } : {}),
            },
            effectivePeriod: {
              start: r.finalStart,
              ...(r.finalOngoing === "N" && r.finalEnd ? { end: r.finalEnd } : {}),
            },
            ...(cleanInd ? { reasonCode: [{ text: `${cleanInd} [${r.finalLinkage}]` }] } : {}),
            dosage: [{ text: `${r.finalDose} ${toCdiscFreq(r.finalFreq) || r.finalFreq}${r.finalRoute ? ` (${r.finalRoute})` : ""}` }],
          },
        };
      }),
    };
    downloadTextFile(
      `${patientCode}_FHIR_R4_MedicationStatement.json`,
      JSON.stringify(fhirBundle, null, 2),
      "application/json;charset=utf-8"
    );
  };

  const exportAuditJson = () => {
    downloadTextFile(
      `${patientCode}_Session_Review_Log_Prototype.json`,
      JSON.stringify(
        {
          patient_code: patientCode,
          generated_at: new Date().toISOString(),
          model: LOCAL_MODEL_METADATA.name,
          disclaimer:
            "Research prototype client-side session review log (NOT a validated 21 CFR Part 11 server-side immutable audit trail).",
          session_logs: auditLogs,
        },
        null,
        2
      ),
      "application/json;charset=utf-8"
    );
  };

  const anomalyTitle = (type: AnomalyType) => {
    switch (type) {
      case "ER_TO_WARD_DUPLICATE":
        return lang === "zh" ? "轉床重複開藥" : "Bed-Transfer Duplicate";
      case "DISCHARGE_TRANSITION":
        return lang === "zh" ? "出院帶藥銜接重疊" : "Discharge Rx Transition";
      case "EARLY_REFILL_LEFTOVER":
        return lang === "zh" ? "提早回診重疊領藥（餘藥順延）" : "Early Refill (Days' Supply Carry-over)";
      case "DOSE_TITRATION":
        return lang === "zh" ? "劑量調整分段" : "Dose Titration Split";
      case "PRN_STAT_CONTEXTUAL":
        return lang === "zh" ? "STAT / PRN 例外" : "STAT / PRN Exception";
      default:
        return lang === "zh" ? "同日重複醫囑" : "Same-Day Duplicate";
    }
  };

  const triageMeta: Record<EdcTriageCategory, { zh: string; en: string; accent: string }> = {
    EXCLUDE_NON_CONMED: { zh: "非 ConMed 排除", en: "Excluded (Non-CM)", accent: "text-slate-500" },
    MH: { zh: "MH 既往病史", en: "MH (Medical History)", accent: "text-slate-900" },
    AE: { zh: "AE 不良事件 (CS)", en: "AE (Clinically Sig.)", accent: "text-red-700" },
    PROPHYLAXIS: { zh: "PROPHYLAXIS 預防", en: "Prophylaxis / Pre-med", accent: "text-blue-700" },
    PENDING_PI_CS_NCS: { zh: "待 PI 判定 (AE/NCS)", en: "Pending PI (CS/NCS)", accent: "text-amber-700" },
  };

  const formatLinkageLabel = (linkage: EdcLinkageType) => {
    switch (linkage) {
      case "AE":
        return lang === "zh" ? "疑似 AE（待 PI 確認）" : "Suspected AE (PI Confirm)";
      case "NCS":
        return lang === "zh" ? "PI 判定非 AE" : "PI Confirmed Non-AE";
      case "PENDING_PI":
        return lang === "zh" ? "待 PI 判定 (AE/非AE)" : "Pending PI (AE/Non-AE)";
      case "PROPHYLAXIS":
        return "PROPHYLAXIS";
      default:
        return "MH";
    }
  };

  return (
    <section id="workbench" className="bg-white py-12">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 space-y-10">
        {/* Top Case Selector + MIMIC-IV CSV Import */}
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900">{t.wbTitle}</h2>
              <p className="mt-1 text-sm text-slate-600">
                {lang === "zh"
                  ? "完整呈現從「未整理之電子病歷（醫囑 / 藥局調劑 / 轉床 / eMAR / 診斷檢驗 / 處置過敏 / SOAP）」→「併用藥物篩選與歸類」→「時序衝突交叉核對」→「標準化 EDC 表單」之四階段流程。"
                  : "End-to-end 4-stage workflow: Unsorted EHR (Orders / Pharmacy Dispense / ADT / eMAR / Dx & Labs / Procedures / Allergies / SOAP) → ConMed Triage → Temporal Reconciliation → Standardized EDC Export."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv"
                onChange={handleCsvUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded border border-slate-900 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50"
              >
                {t.uploadCsvBtn}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile("sample_hospital_orders.csv", SAMPLE_UPLOAD_CSV, "text/csv;charset=utf-8")
                }
                className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:border-slate-300"
              >
                {t.downloadSampleCsvBtn}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile("mimic_iv_3_1_prescriptions_template.csv", SAMPLE_MIMIC_IV_CSV, "text/csv;charset=utf-8")
                }
                className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:border-slate-300"
              >
                {t.downloadMimicCsvBtn}
              </button>
            </div>
          </div>

          {smartStatus && (
            <div className="mt-3 border-l-2 border-blue-600 bg-blue-50/60 px-3 py-2 text-xs font-medium text-blue-900">
              {smartStatus}
            </div>
          )}

          {smartError && (
            <div className="mt-3 border-l-2 border-red-600 bg-red-50 px-3 py-2 text-xs text-red-800">
              <strong>SMART on FHIR Error: </strong>
              {smartError}
            </div>
          )}

          {uploadNotice && (
            <div className="mt-3 border-l-2 border-slate-900 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              {uploadNotice}
            </div>
          )}

          {/* Active Data Source Switcher: cleanly separates Live FHIR / Local CSV from Built-in Cases */}
          {externalSourceMeta ? (
            <div className="mt-4 border border-slate-900 bg-slate-50/70 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-900">
                    {externalSourceMeta.kind === "smart-fhir"
                      ? lang === "zh"
                        ? "[目前資料來源：SMART on FHIR R4 實機連線]"
                        : "[ACTIVE SOURCE: LIVE SMART ON FHIR R4]"
                      : lang === "zh"
                      ? "[目前資料來源：本地 CSV 匯入]"
                      : "[ACTIVE SOURCE: LOCAL CSV IMPORT]"}
                  </div>
                  <div className="mt-1 text-sm font-bold text-slate-900">
                    {lang === "zh" ? externalSourceMeta.titleZh : externalSourceMeta.titleEn}
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    {lang === "zh" ? externalSourceMeta.subtitleZh : externalSourceMeta.subtitleEn}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {externalSourceMeta.kind === "csv" && csvSubjects.length > 1 && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                      <span className="font-medium">
                        {lang === "zh" ? "隔離受試者：" : "Isolated Subject:"}
                      </span>
                      <select
                        value={activeCsvSubjectIdx}
                        onChange={(e) => {
                          const nextIdx = Number(e.target.value);
                          setActiveCsvSubjectIdx(nextIdx);
                          const chosen = csvSubjects[nextIdx];
                          if (chosen) {
                            applyCsvSubject(
                              chosen,
                              externalSourceMeta.titleEn.replace(/^Local CSV Import:\s*/, ""),
                              patientCode.includes("MIMIC") ? "mimic-iv-3.1" : "standard",
                              chosen.orders.length,
                              0,
                              csvSubjects.length
                            );
                          }
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900"
                      >
                        {csvSubjects.map((s, idx) => (
                          <option key={s.maskedCode} value={idx}>
                            {s.maskedCode} ({s.orders.length} orders)
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={() => loadLongitudinalCase(LONGITUDINAL_CASES[0])}
                    className="rounded border border-slate-900 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-100"
                  >
                    {lang === "zh" ? "切換回內建模擬病歷" : "Switch to Built-in Cases"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4">
              <div className="mb-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {lang === "zh"
                  ? "目前資料來源：內建模擬受試者病歷（跨門診／急診／住院）"
                  : "Active Source: Built-in Simulated Patient Cases (OPD / ER / Inpatient)"}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {LONGITUDINAL_CASES.map((lc) => {
                  const active = activeCaseId === lc.id;
                  return (
                    <button
                      type="button"
                      key={lc.id}
                      onClick={() => loadLongitudinalCase(lc)}
                      className={`rounded border p-3.5 text-left transition ${
                        active
                          ? "border-slate-900 bg-slate-50"
                          : "border-slate-200 bg-white hover:border-slate-400"
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {lang === "zh" ? lc.title_zh : lc.title_en}
                        </span>
                        {active && (
                          <span className="shrink-0 font-mono text-[10px] font-semibold text-slate-900">
                            {lang === "zh" ? "[目前檢視]" : "[Active]"}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] leading-relaxed text-slate-600">
                        {lang === "zh" ? lc.subtitle_zh : lc.subtitle_en}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Subject Header & Global Controls */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-y border-slate-200 py-3 text-xs">
            <div className="text-slate-700">
              <strong className="font-mono text-slate-900">{patientCode}</strong>
              <span className="ml-2 text-slate-500">
                {lang === "zh" ? demographics.zh : demographics.en}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-1.5 font-medium text-slate-700">
                <span>{t.trialDay1Label}</span>
                <input
                  type="date"
                  value={trialDay1}
                  onChange={(e) => {
                    setTrialDay1(e.target.value);
                    revokeAllApprovals(`Trial Day 1 changed to ${e.target.value}`);
                  }}
                  className="rounded border border-slate-300 px-2 py-0.5 font-mono text-xs text-slate-800"
                />
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (carryoverMode !== "carryover") {
                      setCarryoverMode("carryover");
                      revokeAllApprovals("Switched to carryover mode");
                    }
                  }}
                  className={`rounded border px-2 py-0.5 text-xs ${
                    carryoverMode === "carryover"
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-600"
                  }`}
                >
                  {t.modeCarryover}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (carryoverMode !== "split") {
                      setCarryoverMode("split");
                      revokeAllApprovals("Switched to split mode");
                    }
                  }}
                  className={`rounded border px-2 py-0.5 text-xs ${
                    carryoverMode === "split"
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-600"
                  }`}
                >
                  {t.modeSplit}
                </button>
              </div>
            </div>
          </div>

          {/* Patient Clinical Course Summary (crisp 2-line clinician handoff: PMH + Recent Visit) */}
          <div className="mt-3 border-l-2 border-slate-900 bg-slate-50/50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
            <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-900">
              {lang === "zh" ? "病人病史與本次就診摘要" : "Patient History & Current Visit Summary"}
            </div>
            <div className="whitespace-pre-line">{lang === "zh" ? clinicalCourse.zh : clinicalCourse.en}</div>
          </div>

          {/* Configurable Trial Protocol Rule Panel (Reads Protocol Pre-medication & Study Drug rules) */}
          <div className="mt-3 border border-slate-200 bg-slate-50/50 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-bold text-slate-900">
                  {lang === "zh" ? "試驗計畫書規則設定（Protocol Config）" : "Trial Protocol Rules"}
                </span>
                <span className="font-mono text-[11px] text-slate-600">
                  {protocolConfig.protocol_id} · Study Drug: {protocolConfig.study_drug_keywords.join(", ")}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={protocolInputRef}
                  type="file"
                  accept=".json"
                  onChange={handleProtocolUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => protocolInputRef.current?.click()}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-slate-500"
                >
                  {lang === "zh" ? "匯入 Protocol JSON" : "Import Protocol JSON"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `${protocolConfig.protocol_id}_protocol_rules.json`,
                      JSON.stringify(protocolConfig, null, 2),
                      "application/json;charset=utf-8"
                    )
                  }
                  className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:border-slate-400"
                >
                  {lang === "zh" ? "下載設定 JSON" : "Export JSON"}
                </button>
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="font-medium text-slate-700">
                {lang === "zh" ? "Protocol 規範 Pre-medication 成分：" : "Protocol Pre-med Ingredients:"}
              </span>
              {Array.from(
                new Set([...COMMON_PREMED_CANDIDATES, ...protocolConfig.premed_ingredients])
              ).map((ing) => {
                const checked = protocolConfig.premed_ingredients.includes(ing);
                return (
                  <label
                    key={ing}
                    className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-slate-800"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePremedIngredient(ing)}
                      className="accent-slate-900"
                    />
                    <span className={checked ? "font-semibold text-slate-900" : "text-slate-400"}>
                      {ing}
                    </span>
                  </label>
                );
              })}

              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={customPremedInput}
                  onChange={(e) => setCustomPremedInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustomPremed();
                    }
                  }}
                  placeholder={lang === "zh" ? "新增標準成分..." : "Add CMDECOD..."}
                  className="w-32 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={addCustomPremed}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-slate-500"
                >
                  +
                </button>
              </div>
            </div>

            <div className="mt-2.5 border-t border-slate-200 pt-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-700">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <label className="inline-flex items-center gap-1.5 font-medium">
                  <span className="font-bold text-slate-900">
                    {lang === "zh" ? "Protocol AE / CTCAE v5.0 分級門檻：" : "Protocol AE / CTCAE v5.0 Threshold:"}
                  </span>
                  <select
                    value={protocolConfig.ctcae_min_ae_grade ?? 2}
                    onChange={(e) => {
                      const nextGrade = Number(e.target.value) as 1 | 2;
                      setProtocolConfig((prev) => ({
                        ...prev,
                        ctcae_min_ae_grade: nextGrade,
                      }));
                      revokeAllApprovals(`CTCAE threshold changed to Grade >= ${nextGrade}`);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-800"
                  >
                    <option value={2}>
                      {lang === "zh"
                        ? "Grade ≥ 2（處方醫療介入／住院）判 AE，Grade 1 / PRN 待 PI 判定"
                        : "Grade ≥ 2 (Rx/Hospitalization) → AE; Grade 1/PRN → Pending PI"}
                    </option>
                    <option value={1}>
                      {lang === "zh"
                        ? "Grade ≥ 1（含輕微／PRN）一律自動通報 AE"
                        : "Grade ≥ 1 (including mild/PRN) → Auto-flag AE"}
                    </option>
                  </select>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={protocolConfig.exclude_index_disease_therapy !== false}
                    onChange={(e) => {
                      setProtocolConfig((prev) => ({
                        ...prev,
                        exclude_index_disease_therapy: e.target.checked,
                      }));
                      revokeAllApprovals("Index malignancy chemo rule toggled");
                    }}
                    className="accent-slate-900"
                  />
                  <span>
                    {lang === "zh"
                      ? "試驗前基礎惡性腫瘤治療（< Day 1 ATC L01 化療）歸入 MH，不誤報為 AE"
                      : "Classify prior index malignancy chemo (< Day 1 ATC L01) as MH, not AE"}
                  </span>
                </label>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={protocolConfig.require_same_day_as_ip}
                  onChange={(e) => {
                    setProtocolConfig((prev) => ({
                      ...prev,
                      require_same_day_as_ip: e.target.checked,
                    }));
                    revokeAllApprovals("Protocol Pre-med same-day IP check toggled");
                  }}
                  className="accent-slate-900"
                />
                <span>
                  {lang === "zh"
                    ? "嚴格驗證：僅「與試驗用藥（IP）同日施打」才歸類為 Protocol Pre-med（避免將非輸注日之急性過敏用藥誤判為預防用藥）"
                    : "Strict check: only classify as Protocol Pre-med on Study Drug (IP) dosing dates"}
                </span>
              </label>
              <span>
                {lang === "zh"
                  ? "試著取消勾選 DEXAMETHASONE，觀察下方即時改判為「待 PI 判定」"
                  : "Uncheck DEXAMETHASONE to watch Decadron reclassify as Pending PI live"}
              </span>
            </div>
          </div>
        </div>

        {/* =====================================================================
            STAGE 1: Raw EHR / FHIR Data Inspector (HIS & FHIR R4 Resources)
           ===================================================================== */}
        <div className="border border-slate-200 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Stage 1
              </div>
              <h3 className="text-sm font-bold text-slate-900">
                {lang === "zh"
                  ? "原始電子病歷檢視（門診／急診／住院 HIS・FHIR 資料）"
                  : "Raw EHR & FHIR R4 Inspector (OPD / ER / Inpatient Sources)"}
              </h3>
            </div>
            <div className="flex flex-wrap gap-1 border-b border-slate-200 text-xs">
              {[
                { id: "cpoe", label: lang === "zh" ? `CPOE 原始醫囑 (${orders.length})` : `Orders (${orders.length})` },
                {
                  id: "dispense",
                  label:
                    lang === "zh"
                      ? `藥局調劑紀錄 (${dispenseRecords.length})`
                      : `Pharmacy Dispense (${dispenseRecords.length})`,
                },
                { id: "adt", label: lang === "zh" ? `ADT 轉床動態 (${adtTransfers.length})` : `ADT / Encounter (${adtTransfers.length})` },
                { id: "emar", label: lang === "zh" ? `eMAR 護理給藥 (${emarRecords.length})` : `eMAR Logs (${emarRecords.length})` },
                {
                  id: "dx_labs",
                  label:
                    lang === "zh"
                      ? `診斷・檢驗・處置・過敏 (${diagnoses.length + labsVitals.length + procedures.length + allergies.length})`
                      : `Dx / Labs / Proc / Allergy (${diagnoses.length + labsVitals.length + procedures.length + allergies.length})`,
                },
                { id: "soap", label: lang === "zh" ? "臨床 SOAP 病歷（唯讀原文）" : "SOAP Notes (Read-Only)" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setEhrTab(tab.id as typeof ehrTab)}
                  className={`border-b-2 px-3 py-1.5 text-xs font-medium transition ${
                    ehrTab === tab.id
                      ? "border-slate-900 text-slate-900"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4">
            {ehrTab === "cpoe" && (
              <div className="max-h-60 overflow-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-white">
                    <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                      <th className="px-2 py-1.5">Order ID</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "原始院內醫囑藥名" : "Raw Order Name"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "劑量／頻次／途徑" : "Regimen"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "開立日" : "Start"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "天數" : "Days"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "開立單位" : "Care Unit"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                    {orders.map((o) => (
                      <tr key={o.order_id} className="hover:bg-slate-50">
                        <td className="px-2 py-1.5 text-slate-500">{o.order_id}</td>
                        <td className="px-2 py-1.5 font-sans font-medium text-slate-900">{o.drug_name_raw}</td>
                        <td className="px-2 py-1.5 text-slate-600">
                          {o.dose} · {o.frequency} ({o.route})
                        </td>
                        <td className="px-2 py-1.5 text-slate-700">{o.start_date}</td>
                        <td className="px-2 py-1.5 text-slate-700">{o.days_supply}d</td>
                        <td className="px-2 py-1.5 font-sans text-slate-600">
                          [{o.care_setting}] {o.prescriber_dept}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {ehrTab === "dispense" && (
              <div className="overflow-x-auto">
                {dispenseRecords.length === 0 ? (
                  <p className="py-3 text-xs text-slate-500">
                    {lang === "zh"
                      ? "此資料來源未附帶 FHIR MedicationDispense（藥局實際發藥／退藥紀錄）。"
                      : "No FHIR MedicationDispense records returned by this source."}
                  </p>
                ) : (
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                        <th className="px-2 py-1.5">Dispense ID</th>
                        <th className="px-2 py-1.5">Order ID</th>
                        <th className="px-2 py-1.5">{lang === "zh" ? "領藥／調劑日" : "Dispense Date"}</th>
                        <th className="px-2 py-1.5">{lang === "zh" ? "實發天數" : "Days"}</th>
                        <th className="px-2 py-1.5">{lang === "zh" ? "藥局狀態" : "Status"}</th>
                        <th className="px-2 py-1.5">{lang === "zh" ? "發藥單位與備註" : "Pharmacy & Remark"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                      {dispenseRecords.map((dp) => (
                        <tr
                          key={dp.dispense_id}
                          className={dp.status === "RETURNED_TRANSFER" ? "bg-red-50/40" : ""}
                        >
                          <td className="px-2 py-1.5 text-slate-500">{dp.dispense_id}</td>
                          <td className="px-2 py-1.5 font-semibold text-slate-900">{dp.order_id}</td>
                          <td className="px-2 py-1.5 text-slate-700">{dp.dispense_date}</td>
                          <td className="px-2 py-1.5 text-slate-700">{dp.quantity_days}d</td>
                          <td
                            className={`px-2 py-1.5 font-semibold ${
                              dp.status === "RETURNED_TRANSFER" ? "text-red-700" : "text-slate-700"
                            }`}
                          >
                            {dp.status}
                          </td>
                          <td className="px-2 py-1.5 font-sans text-slate-600">
                            {dp.pharmacy_unit} — {dp.note_zh}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {ehrTab === "adt" && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                      <th className="px-2 py-1.5">Event ID</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "動態事件類型" : "Event Type"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "照護單位／病房" : "Care Unit"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "進入時間" : "In Time"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "轉出／離開時間" : "Out Time"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                    {adtTransfers.map((ev) => (
                      <tr
                        key={ev.event_id}
                        className={
                          ev.event_type === "BED_TRANSFER" || ev.event_type === "DISCHARGE"
                            ? "bg-red-50/40"
                            : ""
                        }
                      >
                        <td className="px-2 py-1.5 text-slate-500">{ev.event_id}</td>
                        <td className="px-2 py-1.5 font-semibold text-slate-900">{ev.event_type}</td>
                        <td className="px-2 py-1.5 font-sans text-slate-800">{ev.care_unit}</td>
                        <td className="px-2 py-1.5 text-slate-700">{ev.in_time}</td>
                        <td className="px-2 py-1.5 text-slate-700">{ev.out_time}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {ehrTab === "emar" && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                      <th className="px-2 py-1.5">Order ID</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "首次給藥時間" : "First Admin"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "最後給藥時間" : "Last Admin"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "實給劑數" : "Doses"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "給藥狀態" : "MAR Status"}</th>
                      <th className="px-2 py-1.5">{lang === "zh" ? "紀錄備註" : "Remark"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                    {emarRecords.map((em) => (
                      <tr key={em.order_id}>
                        <td className="px-2 py-1.5 font-semibold text-slate-900">{em.order_id}</td>
                        <td className="px-2 py-1.5 text-slate-700">{em.first_admin}</td>
                        <td className="px-2 py-1.5 text-slate-700">{em.last_admin}</td>
                        <td className="px-2 py-1.5 text-slate-700">{em.doses_given}</td>
                        <td
                          className={`px-2 py-1.5 font-semibold ${
                            em.status === "STOPPED_AFTER_TRANSFER" ? "text-red-700" : "text-slate-700"
                          }`}
                        >
                          {em.status}
                        </td>
                        <td className="px-2 py-1.5 font-sans text-slate-600">{em.note_zh}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {ehrTab === "dx_labs" && (
              <div className="grid gap-6 md:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-slate-800">
                    {lang === "zh" ? "ICD-10 診斷清單（Problem List）" : "ICD-10 Problem List"}
                  </div>
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                        <th className="py-1.5 pr-2">ICD-10</th>
                        <th className="py-1.5 px-2">{lang === "zh" ? "診斷" : "Diagnosis"}</th>
                        <th className="py-1.5 px-2">{lang === "zh" ? "起始日" : "Onset"}</th>
                        <th className="py-1.5 pl-2">{lang === "zh" ? "屬性" : "Class"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[11px]">
                      {syncedDiagnoses.map((dx, dIdx) => (
                        <tr key={`${dx.icd10}-${dx.onset_date}-${dIdx}`}>
                          <td className="py-1.5 pr-2 font-mono font-semibold text-slate-900">{dx.icd10}</td>
                          <td className="py-1.5 px-2 text-slate-700">
                            {lang === "zh" ? dx.description_zh : dx.description}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-slate-600">{dx.onset_date}</td>
                          <td
                            className={`py-1.5 pl-2 font-mono font-semibold ${
                              dx.status === "NEW_AE"
                                ? "text-red-700"
                                : dx.status === "INDEX_DISEASE"
                                ? "text-blue-700"
                                : "text-slate-600"
                            }`}
                          >
                            {dx.status}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <div className="mb-1.5 text-xs font-semibold text-slate-800">
                    {lang === "zh" ? "關鍵生命徵象與檢驗值（Observation）" : "Key Vitals & Lab Abnormalities"}
                  </div>
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                        <th className="py-1.5 pr-2">{lang === "zh" ? "日期" : "Date"}</th>
                        <th className="py-1.5 px-2">{lang === "zh" ? "項目" : "Parameter"}</th>
                        <th className="py-1.5 px-2">{lang === "zh" ? "數值" : "Result"}</th>
                        <th className="py-1.5 pl-2">Flag</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[11px]">
                      {labsVitals.map((lv, i) => (
                        <tr key={i}>
                          <td className="py-1.5 pr-2 font-mono text-slate-600">{lv.date}</td>
                          <td className="py-1.5 px-2 text-slate-800">{lv.item}</td>
                          <td className="py-1.5 px-2 font-mono font-semibold text-slate-900">{lv.value}</td>
                          <td
                            className={`py-1.5 pl-2 font-mono font-bold ${
                              lv.flag === "NORMAL" ? "text-slate-500" : "text-red-700"
                            }`}
                          >
                            {lv.flag}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <div className="mb-1.5 text-xs font-semibold text-slate-800">
                    {lang === "zh" ? "處置與檢查紀錄（FHIR Procedure）" : "Procedures & Interventions (FHIR Procedure)"}
                  </div>
                  {procedures.length === 0 ? (
                    <p className="text-[11px] text-slate-400">
                      {lang === "zh" ? "尚無紀錄處置項目。" : "No procedures recorded."}
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                          <th className="py-1.5 pr-2">{lang === "zh" ? "日期" : "Date"}</th>
                          <th className="py-1.5 px-2">{lang === "zh" ? "代碼" : "Code"}</th>
                          <th className="py-1.5 pl-2">{lang === "zh" ? "處置項目與佐證用途" : "Procedure"}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-[11px]">
                        {procedures.map((pr) => (
                          <tr key={pr.procedure_id}>
                            <td className="py-1.5 pr-2 font-mono text-slate-600 whitespace-nowrap">{pr.date}</td>
                            <td className="py-1.5 px-2 font-mono font-semibold text-slate-900">{pr.code}</td>
                            <td className="py-1.5 pl-2 text-slate-700">
                              <div className="font-medium text-slate-900">
                                {lang === "zh" ? pr.description_zh : pr.description}
                              </div>
                              {pr.note_zh && <div className="text-[10px] text-slate-500">{pr.note_zh}</div>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div>
                  <div className="mb-1.5 text-xs font-semibold text-slate-800">
                    {lang === "zh" ? "過敏與不良反應史（FHIR AllergyIntolerance）" : "Allergies & Adverse Reactions"}
                  </div>
                  {allergies.length === 0 ? (
                    <p className="text-[11px] text-slate-400">
                      {lang === "zh" ? "尚無藥物過敏或不良反應通報。" : "No allergies recorded."}
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                          <th className="py-1.5 pr-2">{lang === "zh" ? "通報日" : "Date"}</th>
                          <th className="py-1.5 px-2">{lang === "zh" ? "過敏原／反應" : "Substance & Reaction"}</th>
                          <th className="py-1.5 pl-2">{lang === "zh" ? "嚴重度" : "Severity"}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-[11px]">
                        {allergies.map((al) => (
                          <tr key={al.allergy_id}>
                            <td className="py-1.5 pr-2 font-mono text-slate-600 whitespace-nowrap">
                              {al.recorded_date}
                            </td>
                            <td className="py-1.5 px-2 text-slate-700">
                              <div className="font-medium text-slate-900">{al.substance}</div>
                              <div className="text-[10px] text-slate-500">
                                {lang === "zh" ? al.reaction_zh : al.reaction}
                              </div>
                            </td>
                            <td
                              className={`py-1.5 pl-2 font-mono font-bold ${
                                al.severity === "SEVERE" || al.severity === "MODERATE"
                                  ? "text-red-700"
                                  : "text-slate-600"
                              }`}
                            >
                              {al.severity}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {ehrTab === "soap" && (
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-500">
                    {lang === "zh"
                      ? "依 GCP ALCOA+ 原則，原始 SOAP 病歷預設為唯讀（Read-Only）；若需測試本地 NLP 模型反應，可手動開啟沙盒編修模式："
                      : "Per GCP ALCOA+ Original principle, source SOAP notes are Read-Only by default. Enable sandbox mode to test live NLP response:"}
                  </p>
                  <button
                    type="button"
                    onClick={() => setAllowSoapSandboxEdit((v) => !v)}
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                      allowSoapSandboxEdit
                        ? "border-amber-600 bg-amber-50 text-amber-800"
                        : "border-slate-300 bg-white text-slate-600 hover:border-slate-400"
                    }`}
                  >
                    {allowSoapSandboxEdit
                      ? lang === "zh"
                        ? "鎖定為唯讀原文"
                        : "Lock Read-Only"
                      : lang === "zh"
                      ? "解鎖沙盒編修（僅測試用）"
                      : "Unlock Sandbox Edit"}
                  </button>
                </div>
                <textarea
                  rows={9}
                  readOnly={!allowSoapSandboxEdit}
                  value={clinicalNote}
                  onChange={(e) => {
                    if (allowSoapSandboxEdit) {
                      setClinicalNote(e.target.value);
                      revokeAllApprovals("SOAP sandbox text edited");
                    }
                  }}
                  className={`w-full rounded border p-3 font-mono text-xs leading-relaxed focus:outline-none ${
                    allowSoapSandboxEdit
                      ? "border-amber-400 bg-white text-slate-900 focus:border-slate-900"
                      : "border-slate-200 bg-slate-50 text-slate-700"
                  }`}
                />
              </div>
            )}
          </div>
        </div>

        {/* =====================================================================
            STAGE 2: Automated EDC Triage Funnel (Messy Orders -> EDC Categories)
           ===================================================================== */}
        <div className="border border-slate-200 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Stage 2
              </div>
              <h3 className="text-sm font-bold text-slate-900">
                {lang === "zh"
                  ? `併用藥物篩選與歸類（${reconciliation.summary.total_raw_orders} 筆原始醫囑 → 篩出 ${reconciliation.summary.total_included_orders} 筆併用藥 → 整併為 ${reconciliation.summary.total_proposed_edc_rows} 筆 EDC 紀錄）`
                  : `ConMed Screening & Classification (${reconciliation.summary.total_raw_orders} Raw Orders → ${reconciliation.summary.total_included_orders} Eligible ConMeds → ${reconciliation.summary.total_proposed_edc_rows} Reconciled EDC Rows)`}
              </h3>
            </div>
            <span className="text-[11px] text-slate-500">
              {lang === "zh" ? "點選各類別可檢視分流依據" : "Click any bucket to inspect triage rationale"}
            </span>
          </div>

          {/* Triage Bucket Clickable Strip */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <button
              type="button"
              onClick={() => setSelectedTriageBucket("ALL")}
              className={`border p-2.5 text-left transition ${
                selectedTriageBucket === "ALL"
                  ? "border-slate-900 bg-slate-50"
                  : "border-slate-200 bg-white hover:border-slate-400"
              }`}
            >
              <div className="text-[11px] text-slate-500">{lang === "zh" ? "全部原始醫囑" : "All Raw Orders"}</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-slate-900">
                {reconciliation.summary.total_raw_orders}
              </div>
            </button>

            {(
              [
                "EXCLUDE_NON_CONMED",
                "MH",
                "AE",
                "PROPHYLAXIS",
                "PENDING_PI_CS_NCS",
              ] as EdcTriageCategory[]
            ).map((cat) => {
              const active = selectedTriageBucket === cat;
              return (
                <button
                  type="button"
                  key={cat}
                  onClick={() => setSelectedTriageBucket(cat)}
                  className={`border p-2.5 text-left transition ${
                    active
                      ? "border-slate-900 bg-slate-50"
                      : "border-slate-200 bg-white hover:border-slate-400"
                  }`}
                >
                  <div className={`text-[11px] font-semibold ${triageMeta[cat].accent}`}>
                    {lang === "zh" ? triageMeta[cat].zh : triageMeta[cat].en}
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-slate-900">
                    {reconciliation.triage_counts[cat]}
                  </div>
                </button>
              );
            })}
          </div>

          <p className="mt-2 text-[11px] text-slate-500">
            {lang === "zh"
              ? "ICH-GCP 分流原則：並非單靠給藥日期判定 AE——試驗日後新增用藥須具備「新診斷（ICD-10）或異常檢驗值」等客觀佐證才歸類為 AE (CS)；缺乏客觀異常佐證之試驗日後醫囑或 PRN 用藥，將標記為「待 PI 判定 (AE/NCS)」供主持人評估是否具臨床意義（CS vs. NCS）。"
              : "ICH-GCP Triage Principle: Post-Trial Day 1 start dates alone do not establish an AE. Objective corroboration (new ICD-10 diagnosis or abnormal lab) is required for AE (CS); uncorroborated post-Day 1 or PRN orders are held as Pending PI (CS/NCS) for Investigator evaluation."}
          </p>

          {/* Filtered Triage Inspection Table */}
          <div className="mt-4 max-h-52 overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-white">
                <tr className="border-y border-slate-300 text-[11px] font-semibold text-slate-600">
                  <th className="px-2 py-1.5">Order</th>
                  <th className="px-2 py-1.5">{lang === "zh" ? "EDC 分類" : "EDC Bucket"}</th>
                  <th className="px-2 py-1.5">{lang === "zh" ? "原始醫囑 → 標準成分 (ATC)" : "Raw → Standardized (ATC)"}</th>
                  <th className="px-2 py-1.5">{lang === "zh" ? "醫囑起訖時間" : "Order Dates"}</th>
                  <th className="px-2 py-1.5">{lang === "zh" ? "篩選歸類依據" : "Triage Rationale"}</th>
                  <th className="px-2 py-1.5">{lang === "zh" ? "佐證來源" : "Sources"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[11px]">
                {visibleTriagedOrders.map((o) => (
                  <tr key={o.order_id} className={o.is_non_conmed ? "text-slate-400 line-through decoration-slate-300" : ""}>
                    <td className="px-2 py-1.5 font-mono whitespace-nowrap">{o.order_id}</td>
                    <td className={`px-2 py-1.5 font-semibold whitespace-nowrap no-underline ${triageMeta[o.triage_category].accent}`}>
                      {lang === "zh" ? triageMeta[o.triage_category].zh : triageMeta[o.triage_category].en}
                    </td>
                    <td className="px-2 py-1.5">
                      <span className="font-medium text-slate-800">{o.cmtrt}</span>
                      <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                        → {o.cmdecod} ({o.atc_code})
                      </span>
                    </td>
                    <td className="px-2 py-1.5 font-mono whitespace-nowrap text-slate-700">
                      {o.start_date} ~ {o.end_date} ({o.days_supply}d)
                    </td>
                    <td className="px-2 py-1.5 text-slate-600">
                      {lang === "zh" ? o.triage_reason_zh : o.triage_reason_en}
                    </td>
                    <td className="px-2 py-1.5 text-[11px] text-slate-600">
                      {(lang === "zh" ? o.triage_sources : o.triage_sources_en).join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* =====================================================================
            STAGE 3: Multi-Source Cross-Reference, Timeline & Zero-Leak XAI Proof
           ===================================================================== */}
        <div>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Stage 3
              </div>
              <h3 className="text-sm font-bold text-slate-900">
                {lang === "zh"
                  ? "用藥時序對照與衝突核對（醫囑 × 調劑 × 轉床 × eMAR × 檢驗）"
                  : "Medication Timeline & Cross-System Discrepancy Proof"}
              </h3>
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  { id: "ALL", zh: "全部 ConMed", en: "All ConMed" },
                  { id: "ANOMALIES", zh: `僅顯示有矛盾 (${reconciliation.anomalies.length})`, en: `Discrepancies Only (${reconciliation.anomalies.length})` },
                  { id: "MH", zh: "MH 既往病史", en: "MH" },
                  { id: "AE", zh: "AE 不良事件 (CS)", en: "AE (CS)" },
                  { id: "PENDING_PI_CS_NCS", zh: "待 PI 判定", en: "Pending PI" },
                  { id: "PROPHYLAXIS", zh: "預防用藥", en: "Prophylaxis" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setTimelineFilter(f.id)}
                  className={`rounded border px-2.5 py-1 text-xs ${
                    timelineFilter === f.id
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-600 hover:border-slate-400"
                  }`}
                >
                  {lang === "zh" ? f.zh : f.en}
                </button>
              ))}
            </div>
          </div>

          <MedicationTimeline
            orders={timelineOrders}
            anomalies={reconciliation.anomalies}
            trialDay1={trialDay1}
            lang={lang}
            selectedAnomalyId={selectedAnomalyId}
            onSelectAnomaly={setSelectedAnomalyId}
          />

          {/* Discrepancy Cards with Multi-Source Proof (CPOE + ADT + eMAR + Labs + Objective SOAP) */}
          <div className="mt-6">
            <h4 className="text-sm font-bold text-slate-900">{t.anomaliesTitle}</h4>
            {reconciliation.anomalies.length === 0 ? (
              <p className="mt-2 border-l-2 border-slate-300 pl-3 text-xs text-slate-600">{t.noAnomalies}</p>
            ) : (
              <div className="mt-3 grid gap-4 lg:grid-cols-2">
                {reconciliation.anomalies.map((anm) => {
                  const isSel = selectedAnomalyId === anm.anomaly_id;
                  const traceOpen = expandedTraceIds[anm.anomaly_id] ?? true;
                  const matchedQuotes = anomalyEvidenceMap.get(anm.anomaly_id) || [];
                  const borderAccent =
                    anm.severity === "high"
                      ? "border-l-red-600"
                      : anm.severity === "medium"
                      ? "border-l-amber-500"
                      : "border-l-slate-400";

                  return (
                    <div
                      key={anm.anomaly_id}
                      onClick={() => setSelectedAnomalyId(isSel ? null : anm.anomaly_id)}
                      className={`cursor-pointer border border-slate-200 border-l-2 p-4 transition ${borderAccent} ${
                        isSel ? "bg-slate-50" : "bg-white hover:bg-slate-50/40"
                      }`}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span
                            className={`text-xs font-bold ${
                              anm.severity === "high"
                                ? "text-red-700"
                                : anm.severity === "medium"
                                ? "text-amber-800"
                                : "text-slate-700"
                            }`}
                          >
                            {anomalyTitle(anm.type)}
                          </span>
                          <span className="font-mono text-xs font-semibold text-slate-900">
                            {anm.cmdecod} ({anm.atc_code})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedTraceIds((prev) => ({
                              ...prev,
                              [anm.anomaly_id]: !traceOpen,
                            }));
                          }}
                          className="text-[11px] font-medium text-slate-500 underline underline-offset-2 hover:text-slate-900"
                        >
                          {traceOpen
                            ? lang === "zh"
                              ? "收合判定依據"
                              : "Hide trace"
                            : lang === "zh"
                            ? "展開判定依據"
                            : "Show trace"}
                        </button>
                      </div>

                      {/* Explicit Order Timestamps & Regimen Comparison Box */}
                      <div className="mt-2 space-y-1 border-y border-slate-100 py-1.5 font-mono text-[11px] text-slate-700">
                        {anm.order_spans.map((sp, spi) => (
                          <div key={spi} className="flex flex-wrap items-baseline justify-between gap-x-2">
                            <span>
                              <strong className="text-slate-900">{sp.order_id}</strong>{" "}
                              <span className="font-sans text-slate-600">[{sp.unit}]</span>{" "}
                              <span className="font-sans font-medium text-slate-800">{sp.cmtrt}</span>{" "}
                              <span className="text-slate-500">({sp.regimen})</span>
                            </span>
                            <span className="font-semibold text-slate-900">
                              {sp.start_date} ~ {sp.end_date} ({sp.days}d)
                            </span>
                          </div>
                        ))}
                        <div className="text-[11px] font-semibold text-red-700">
                          {lang === "zh" ? "重疊區間：" : "Overlap Window: "}
                          {anm.overlap_start_date} ~ {anm.overlap_end_date}（{anm.overlap_days}d）
                          {anm.carryover_end_date && (
                            <span className="ml-2 text-amber-800">
                              → {lang === "zh" ? "順延後結束日" : "Carry-over End"}: {anm.carryover_end_date}
                              {anm.mpr ? ` (MPR=${anm.mpr.toFixed(2)})` : ""}
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="mt-2 text-xs leading-6 text-slate-800">
                        {lang === "zh" ? anm.summary_zh : anm.summary_en}
                      </p>
                      <p className="mt-1 text-xs leading-6 text-slate-700">
                        <strong className="text-slate-900">
                          {lang === "zh" ? "建議：" : "Recommendation: "}
                        </strong>
                        {lang === "zh" ? anm.recommended_action_zh : anm.recommended_action_en}
                      </p>

                      {/* Multi-Source EHR Cross-Reference Citations + Rule Firing Path (Zero Note Leakage!) */}
                      {traceOpen && (
                        <div className="mt-3 border-t border-slate-100 pt-2.5 space-y-2 text-[11px] text-slate-600">
                          <div className="font-semibold text-slate-800">
                            {lang === "zh" ? "跨系統交叉佐證與規則判定依據（XAI）" : "Multi-Source Cross-Reference & Rule Proof (XAI)"}
                          </div>
                          <ul className="space-y-1">
                            {anm.decision_trace.multi_source_citations.map((cit, ci) => (
                              <li key={ci} className="leading-relaxed">
                                <span className="mr-1.5 font-mono font-bold text-slate-900">
                                  [{cit.source}]
                                </span>
                                <span>{lang === "zh" ? cit.text_zh : cit.text_en}</span>
                              </li>
                            ))}
                          </ul>

                          <div className="font-mono text-[11px] text-slate-700">
                            <span className="font-sans font-semibold text-slate-800">
                              {lang === "zh" ? "日期算式驗證：" : "Calendar Math: "}
                            </span>
                            {lang === "zh"
                              ? anm.decision_trace.calendar_math_proof_zh
                              : anm.decision_trace.calendar_math_proof_en}
                          </div>

                          <div>
                            <div className="font-semibold text-slate-800">
                              {lang === "zh" ? "規則篩選路徑：" : "Rule Verification Path:"}
                            </div>
                            <ul className="mt-1 space-y-0.5 pl-1">
                              {anm.decision_trace.rule_checks.map((rc, ri) => (
                                <li key={ri} className="flex items-start gap-1.5">
                                  <span
                                    className={`font-mono font-bold ${
                                      rc.passed ? "text-red-700" : "text-slate-400"
                                    }`}
                                  >
                                    {rc.passed ? "[✓]" : "[–]"}
                                  </span>
                                  <span>
                                    <span className="text-slate-700">
                                      {lang === "zh" ? rc.label_zh : rc.label_en}：
                                    </span>{" "}
                                    <span className={rc.passed ? "font-medium text-slate-900" : "text-slate-500"}>
                                      {lang === "zh" ? rc.detail_zh : rc.detail_en}
                                    </span>
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>

                          {matchedQuotes.length > 0 && (
                            <div className="pt-1">
                              <div className="font-semibold text-slate-700">
                                {lang === "zh" ? "對應客觀 SOAP 病歷摘錄：" : "Objective SOAP Note Excerpt:"}
                              </div>
                              {matchedQuotes.slice(0, 1).map((q, qi) => (
                                <blockquote
                                  key={qi}
                                  className="mt-1 border-l-2 border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-700"
                                >
                                  {renderHighlightedText(q.text, q.matchedTerms)}
                                </blockquote>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* =====================================================================
            STAGE 4: Standardized Multi-Drug EDC ConMed Table (HITL + Export)
           ===================================================================== */}
        <div className="border-t border-slate-200 pt-6">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Stage 4
          </div>
          <h3 className="text-sm font-bold text-slate-900">{t.edcTableTitle}</h3>
          <p className="mt-1 text-xs text-slate-600">{t.edcTableDesc}</p>

          {/* Structured ICH E2A SAE Hospitalization Alert Banner (Decoupled from CTCAE Severity Grade) */}
          {reconciliation.sae_hospitalization_events.length > 0 && (
            <div className="mt-3 border-l-4 border-red-600 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-900">
              <div className="font-bold">
                {lang === "zh"
                  ? `SAE 嚴重性警示（ICH E2A）：偵測到 ${reconciliation.sae_hospitalization_events.length} 起試驗期間住院事件（與 CTCAE 嚴重度獨立）`
                  : `ICH E2A SAE Seriousness Alert: ${reconciliation.sae_hospitalization_events.length} post-Day 1 inpatient admission(s) detected`}
              </div>
              <ul className="mt-1 list-disc pl-4 space-y-0.5 text-[11px] text-red-800">
                {reconciliation.sae_hospitalization_events.map((ev, i) => (
                  <li key={i}>{lang === "zh" ? ev.reason_zh : ev.reason_en}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-700">
                  <th className="px-2 py-2.5">{t.colStatus}</th>
                  <th className="px-2 py-2.5">{t.colCmtrt}</th>
                  <th className="px-2 py-2.5">{t.colCmdecod}</th>
                  <th className="px-2 py-2.5">{t.colRegimen}</th>
                  <th className="px-2 py-2.5">{t.colDates}</th>
                  <th className="px-2 py-2.5">{t.colIndication}</th>
                  <th className="px-2 py-2.5">{t.colLinkage}</th>
                  <th className="px-2 py-2.5 text-right">{t.colAction}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 border-b border-slate-900">
                {enrichedEdcRows.map((row) => {
                  const isEditing = editingRowId === row.row_key && editDraft !== null;
                  const xaiOpen = expandedXaiRowId === row.row_key;
                  return (
                    <React.Fragment key={row.row_key}>
                      <tr className={row.approved ? "bg-slate-50/70" : "bg-white"}>
                        <td className="px-2 py-3 font-mono text-[11px]">
                          {row.approved ? (
                            <span className="font-semibold text-slate-900">✓ {t.btnApproved}</span>
                          ) : (
                            <span className="text-amber-700">Pending</span>
                          )}
                        </td>

                        <td className="px-2 py-3">
                          <div className="font-medium text-slate-900">{row.cmtrt}</div>
                          {row.source_cmtrt_list.length > 1 && (
                            <div className="mt-0.5 text-[10px] text-slate-500">
                              {lang === "zh" ? "含跨品名來源：" : "Linked brands: "}
                              {row.source_cmtrt_list.join(" · ")}
                            </div>
                          )}
                          <div className="mt-0.5 text-[10px] text-slate-500">
                            {lang === "zh" ? row.reconciliation_note_zh : row.reconciliation_note}
                          </div>
                        </td>

                        <td className="px-2 py-3 font-mono">
                          {isEditing ? (
                            <div className="flex flex-col gap-1">
                              <input
                                type="text"
                                placeholder="CMDECOD"
                                value={editDraft.cmdecod}
                                onChange={(e) => setEditDraft({ ...editDraft, cmdecod: e.target.value })}
                                className="w-32 rounded border border-slate-300 px-1.5 py-0.5 text-[11px] font-semibold"
                              />
                              <input
                                type="text"
                                placeholder="WHO ATC"
                                value={editDraft.cmclascd}
                                onChange={(e) => setEditDraft({ ...editDraft, cmclascd: e.target.value })}
                                className="w-24 rounded border border-slate-300 px-1.5 py-0.5 text-[10px]"
                              />
                            </div>
                          ) : (
                            <>
                              <div className="font-semibold text-slate-900">{row.finalCmdecod}</div>
                              <div className="text-[10px] text-slate-500">{row.finalAtc}</div>
                            </>
                          )}
                          {row.is_prohibited && (
                            <div className="mt-0.5 text-[10px] font-bold text-red-700">
                              {lang === "zh" ? "⚠ 計畫書禁用藥警示 (PD)" : "⚠ Prohibited Med (PD)"}
                            </div>
                          )}
                        </td>

                        <td className="px-2 py-3 font-mono text-slate-700">
                          {isEditing ? (
                            <div className="flex flex-col gap-1">
                              <input
                                type="text"
                                placeholder="Dose"
                                value={editDraft.cmdose}
                                onChange={(e) => setEditDraft({ ...editDraft, cmdose: e.target.value })}
                                className="w-24 rounded border border-slate-300 px-1.5 py-0.5 text-[11px]"
                              />
                              <div className="flex gap-1">
                                <input
                                  type="text"
                                  placeholder="Freq"
                                  value={editDraft.cmdosfrq}
                                  onChange={(e) => setEditDraft({ ...editDraft, cmdosfrq: e.target.value })}
                                  className="w-16 rounded border border-slate-300 px-1 py-0.5 text-[10px]"
                                />
                                <input
                                  type="text"
                                  placeholder="Route"
                                  value={editDraft.cmroute}
                                  onChange={(e) => setEditDraft({ ...editDraft, cmroute: e.target.value })}
                                  className="w-14 rounded border border-slate-300 px-1 py-0.5 text-[10px]"
                                />
                              </div>
                            </div>
                          ) : (
                            <>
                              {row.finalDose} · {row.finalFreq} {row.finalRoute ? `(${row.finalRoute})` : ""}
                            </>
                          )}
                        </td>

                        <td className="px-2 py-3 font-mono">
                          {isEditing ? (
                            <div className="flex flex-col gap-1">
                              <input
                                type="text"
                                placeholder="YYYY-MM-DD / YYYY-MM / YYYY"
                                value={editDraft.cmstdtc}
                                onChange={(e) => setEditDraft({ ...editDraft, cmstdtc: e.target.value })}
                                className="w-32 rounded border border-slate-300 px-1.5 py-0.5 text-[11px]"
                              />
                              <input
                                type="text"
                                placeholder={row.finalOngoing === "Y" ? "ONGOING" : "YYYY-MM-DD / YYYY-MM"}
                                disabled={row.finalOngoing === "Y"}
                                value={row.finalOngoing === "Y" ? "" : editDraft.cmendtc}
                                onChange={(e) => setEditDraft({ ...editDraft, cmendtc: e.target.value })}
                                className={`w-32 rounded border px-1.5 py-0.5 text-[11px] ${
                                  row.finalOngoing === "Y"
                                    ? "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                                    : "border-slate-300"
                                }`}
                              />
                              {editError && (
                                <div className="font-sans text-[10px] font-medium text-red-700">{editError}</div>
                              )}
                            </div>
                          ) : (
                            <div>
                              <div className="text-slate-900">
                                {row.finalStart} ~ {row.finalOngoing === "Y" ? "ONGOING" : row.finalEnd}
                              </div>
                              {row.leftover_days > 0 && (
                                <div className="text-[10px] text-amber-700">+{row.leftover_days}d carry-over</div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-2 py-3">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editDraft.indication}
                              onChange={(e) => setEditDraft({ ...editDraft, indication: e.target.value })}
                              className="w-36 rounded border border-slate-300 px-1.5 py-1 text-xs"
                            />
                          ) : (
                            <div>
                              <div className="text-slate-900">{row.finalIndication}</div>
                              <div className="text-[10px] text-slate-500">
                                {(lang === "zh" ? row.triage_sources : row.triage_sources_en).slice(0, 2).join(" · ")}
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="px-2 py-3 font-mono">
                          {isEditing ? (
                            <select
                              value={editDraft.linkage}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  linkage: e.target.value as EdcLinkageType,
                                })
                              }
                              className="rounded border border-slate-300 px-1 py-1 text-xs"
                            >
                              <option value="PENDING_PI">
                                {lang === "zh" ? "待 PI 醫療裁定（AE / 非 AE）" : "Pending PI Medical Review"}
                              </option>
                              <option value="AE">
                                {lang === "zh" ? "疑似 AE（待 PI 簽核）" : "Suspected AE (PI Confirm)"}
                              </option>
                              <option value="MH">
                                {lang === "zh" ? "MH（既往病史）" : "MH (Medical History)"}
                              </option>
                              <option value="PROPHYLAXIS">
                                {lang === "zh" ? "PROPHYLAXIS（預防用藥）" : "PROPHYLAXIS"}
                              </option>
                              <option value="NCS">
                                {lang === "zh" ? "PI 判定非 AE" : "PI Confirmed Non-AE"}
                              </option>
                            </select>
                          ) : (
                            <div>
                              <span
                                className={`font-bold ${
                                  row.finalLinkage === "AE"
                                    ? "text-red-700"
                                    : row.finalLinkage === "PENDING_PI"
                                    ? "text-amber-700"
                                    : row.finalLinkage === "NCS"
                                    ? "text-slate-500"
                                    : row.finalLinkage === "PROPHYLAXIS"
                                    ? "text-blue-700"
                                    : "text-slate-800"
                                }`}
                              >
                                {formatLinkageLabel(row.finalLinkage)}
                              </span>
                              {row.ctcae_grade !== null &&
                                (row.finalLinkage === "AE" || row.finalLinkage === "PENDING_PI") && (
                                  <div
                                    className={`mt-0.5 text-[10px] font-semibold ${
                                      row.ctcae_grade >= 3
                                        ? "text-red-700"
                                        : row.ctcae_grade === 2
                                        ? "text-slate-700"
                                        : "text-amber-700"
                                    }`}
                                  >
                                    {lang === "zh"
                                      ? `AI 參考 Gr.${row.ctcae_grade}（待 PI 確認）`
                                      : `AI Ref Gr.${row.ctcae_grade} (PI Confirm)`}
                                  </div>
                                )}
                              {row.sae_hospitalization_alert && (
                                <div className="mt-0.5 text-[10px] font-bold text-red-700">
                                  {lang === "zh" ? "⚠ 伴隨住院 SAE 評估" : "⚠ Eval Hospitalization SAE"}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-2 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => saveEdit(row)}
                                  className="rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white"
                                >
                                  {t.btnSave}
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelEdit}
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 hover:border-slate-400"
                                >
                                  {lang === "zh" ? "取消" : "Cancel"}
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApprove(row)}
                                  title={
                                    row.approved
                                      ? lang === "zh"
                                        ? "點擊取消確認"
                                        : "Click to unapprove"
                                      : lang === "zh"
                                      ? "點擊確認此筆草稿（AE/CTCAE 仍須由 PI 簽核）"
                                      : "Confirm CRN draft (AE/CTCAE still requires PI sign-off)"
                                  }
                                  className={`rounded border px-2 py-1 text-[11px] font-medium ${
                                    row.approved
                                      ? "border-slate-300 bg-slate-100 text-slate-700 hover:border-red-300 hover:text-red-700"
                                      : "border-slate-900 bg-slate-900 text-white hover:bg-slate-800"
                                  }`}
                                >
                                  {row.approved
                                    ? lang === "zh"
                                      ? "取消確認"
                                      : "Unapprove"
                                    : t.btnApprove}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEdit(row)}
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:border-slate-400"
                                >
                                  {t.btnEdit}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleOngoing(row)}
                                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:border-slate-400"
                                >
                                  {row.finalOngoing === "Y" ? "End" : "Ongoing"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setExpandedXaiRowId(xaiOpen ? null : row.row_key)}
                                  className="text-[11px] font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900"
                                >
                                  {lang === "zh" ? "推理依據" : "XAI"}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>

                      {xaiOpen && (
                        <tr className="bg-slate-50">
                          <td colSpan={8} className="px-4 py-3 text-[11px] text-slate-700">
                            <div className="grid gap-3 md:grid-cols-3">
                              <div>
                                <div className="font-semibold text-slate-900">
                                  {lang === "zh" ? "跨系統臨床佐證（診斷／檢驗／動態）" : "Multi-Source Clinical Evidence"}
                                </div>
                                <div className="mt-1 text-[11px] text-slate-700">
                                  {(lang === "zh" ? row.triage_sources : row.triage_sources_en).join(" ｜ ")}
                                </div>
                                <div className="mt-1 font-mono text-[10px] text-slate-500">
                                  {lang === "zh" ? "整合來源醫囑：" : "Merged Orders: "}
                                  {row.source_order_ids.join(", ")}
                                </div>
                                {row.ctcae_rationale_zh && (
                                  <div
                                    className={`mt-1.5 border-l-2 pl-2 text-[10px] ${
                                      row.triage_category === "PENDING_PI_CS_NCS"
                                        ? "border-amber-500 text-amber-800"
                                        : "border-red-500 text-slate-700"
                                    }`}
                                  >
                                    <span className="font-semibold text-slate-900">
                                      {lang === "zh" ? "NCI-CTCAE v5.0 分級依據：" : "NCI-CTCAE v5.0 Grading: "}
                                    </span>
                                    {lang === "zh" ? row.ctcae_rationale_zh : row.ctcae_rationale_en}
                                  </div>
                                )}
                              </div>

                              <div>
                                <div className="font-semibold text-slate-900">
                                  {lang === "zh"
                                    ? `小模型用藥原因 (${row.aiIndication}) 特徵加分 (wᵢxᵢ)`
                                    : `NLP Indication (${row.aiIndication}) Feature Weights`}
                                </div>
                                <div className="mt-1 flex flex-wrap gap-1 font-mono">
                                  {row.indicationTopFeatures.length > 0 ? (
                                    row.indicationTopFeatures.map((f, fi) => (
                                      <span
                                        key={fi}
                                        className="border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-800"
                                      >
                                        "{f.feature}" (+{f.contribution.toFixed(2)})
                                      </span>
                                    ))
                                  ) : (
                                    <span className="text-slate-400">
                                      {lang === "zh" ? "由結構化診斷／藥品標準碼判定" : "Structured diagnosis / ATC mapping"}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div>
                                <div className="font-semibold text-slate-900">
                                  {lang === "zh"
                                    ? "AE/MH 信心分佈與 XAI 白盒加分拆解"
                                    : "AE/MH Confidence & White-Box XAI Breakdown"}
                                </div>
                                <div className="mt-1 font-mono text-[10px] text-slate-600">
                                  {lang === "zh" ? "模型機率：" : "Softmax: "}
                                  AE {((row.linkageProbs.AE ?? 0) * 100).toFixed(0)}% · MH{" "}
                                  {((row.linkageProbs.MH ?? 0) * 100).toFixed(0)}% · PROPHYLAXIS{" "}
                                  {((row.linkageProbs.PROPHYLAXIS ?? 0) * 100).toFixed(0)}%
                                </div>
                                <div className="mt-1 text-[10px] text-slate-500">
                                  {lang === "zh"
                                    ? `白盒算式 z = b (${row.linkageIntercept >= 0 ? "+" : ""}${row.linkageIntercept.toFixed(2)}) + Σ wᵢxᵢ → 總分 ${row.linkageWinningLogit >= 0 ? "+" : ""}${row.linkageWinningLogit.toFixed(2)}：`
                                    : `Linear logit z = b (${row.linkageIntercept >= 0 ? "+" : ""}${row.linkageIntercept.toFixed(2)}) + Σ wᵢxᵢ = ${row.linkageWinningLogit >= 0 ? "+" : ""}${row.linkageWinningLogit.toFixed(2)}:`}
                                </div>
                                <div className="mt-1 flex flex-wrap gap-1 font-mono">
                                  {row.linkageTopFeatures.map((f, fi) => (
                                    <span
                                      key={fi}
                                      className="border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-800"
                                    >
                                      {f.feature} (+{f.contribution.toFixed(2)})
                                    </span>
                                  ))}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Standard Export Bar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-700">{t.exportTitle}:</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={exportEdcCsv}
                className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                {t.exportEdcCsv}
              </button>
              <button
                type="button"
                onClick={exportDrugMapCsv}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400"
              >
                {t.exportMappingCsv}
              </button>
              <button
                type="button"
                onClick={exportFhirJson}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400"
              >
                {t.exportFhirJson}
              </button>
              <button
                type="button"
                onClick={exportAuditJson}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400"
              >
                {t.exportAuditJson}
              </button>
            </div>
          </div>
        </div>

        {/* Session Review Log Prototype & Clinical Governance Notice (BYOK removed for zero-PHI safety) */}
        <div className="grid gap-6 border-t border-slate-200 pt-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {t.auditTrailTitle}
            </h3>
            {auditLogs.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">{t.auditEmpty}</p>
            ) : (
              <div className="mt-2 max-h-36 space-y-1 overflow-y-auto font-mono text-[11px]">
                {auditLogs.map((log) => (
                  <div key={log.id} className="border-b border-slate-100 py-1 text-slate-700">
                    <span className="text-slate-400">[{log.timestamp}]</span>{" "}
                    <strong className="text-slate-900">{log.action}</strong> {log.edc_id} — {log.detail}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5">
            <div className="border-b border-slate-200 pb-2 text-xs font-semibold text-slate-700">
              {lang === "zh"
                ? "零外流與 GCP 職責分離聲明（Research Prototype）"
                : "Zero-PHI Offline Guarantee & ICH-GCP Scope"}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
              {lang === "zh"
                ? "本原型全程於瀏覽器離線運算，已移除外部公有雲 API Key 輸入介面以杜絕病歷外流風險。本工具定位為研究護理師（CRN）前置核對草稿輔助：所有 AE／非 AE 歸屬、CTCAE 分級與 SAE 通報均屬 AI 輔助訊號，最終醫療判定與電子簽核權限依法歸屬試驗主持人（PI／Sub-I）；正式院內上線須整合後端不可竄改之 21 CFR Part 11 稽核日誌與 SSO 身分驗證。"
                : "All reconciliation and NLP inference run 100% offline in the browser (external cloud API key inputs removed to prevent PHI leakage). This research prototype assists CRN draft preparation only: AE attribution, CTCAE grading, and SAE reporting are advisory signals requiring PI/Sub-I medical sign-off and backend 21 CFR Part 11 audit storage prior to clinical use."}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
