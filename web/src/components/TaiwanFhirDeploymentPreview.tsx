import React, { useState } from "react";
import { Lang } from "../i18n/translations";

interface Props {
  lang: Lang;
}

type FhirResourceKey =
  | "MedicationRequest"
  | "Encounter"
  | "MedicationAdministration"
  | "Condition"
  | "Observation"
  | "DocumentReference";

const FHIR_RESOURCES: Array<{
  key: FhirResourceKey;
  ehrSystemZh: string;
  ehrSystemEn: string;
  count: number;
  fieldsZh: string;
  fieldsEn: string;
  sampleJson: string;
}> = [
  {
    key: "MedicationRequest",
    ehrSystemZh: "CPOE 醫囑與領藥",
    ehrSystemEn: "CPOE Prescriptions",
    count: 22,
    fieldsZh: "健保 10 碼 (NHI) / WHO ATC、劑量、頻次、給藥天數",
    fieldsEn: "NHI 10-digit code / WHO ATC, dose, frequency, days supply",
    sampleJson: `{
  "resourceType": "MedicationRequest",
  "id": "mr-ord-14",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/MedicationRequest-twcore"] },
  "status": "active",
  "medicationCodeableConcept": {
    "text": "Panadol 500mg Tab",
    "coding": [
      { "system": "https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw", "code": "AC32917100", "display": "Panadol 500mg" },
      { "system": "http://www.whocc.no/atc", "code": "N02BE01", "display": "ACETAMINOPHEN" }
    ]
  },
  "authoredOn": "2026-03-15T10:30:00+08:00",
  "dispenseRequest": { "expectedSupplyDuration": { "value": 5, "unit": "d" } }
}`,
  },
  {
    key: "Encounter",
    ehrSystemZh: "ADT 入出院與轉床動態",
    ehrSystemEn: "ADT Bed Transfers",
    count: 8,
    fieldsZh: "location[] 記錄急診 → 5A 病房 → 8B 病房轉床起訖時間與出院時間",
    fieldsEn: "location[] timestamps for ER → Ward 5A → Ward 8B transfer & discharge",
    sampleJson: `{
  "resourceType": "Encounter",
  "id": "enc-20260314-onco",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/Encounter-twcore"] },
  "status": "finished",
  "location": [
    { "location": { "display": "Emergency Department" }, "period": { "start": "2026-03-14T21:15:00+08:00", "end": "2026-03-15T02:30:00+08:00" } },
    { "location": { "display": "General Med Ward 5A" },  "period": { "start": "2026-03-15T02:30:00+08:00", "end": "2026-03-15T10:15:00+08:00" } },
    { "location": { "display": "Oncology Ward 8B" },     "period": { "start": "2026-03-15T10:15:00+08:00", "end": "2026-03-21T14:00:00+08:00" } }
  ]
}`,
  },
  {
    key: "MedicationAdministration",
    ehrSystemZh: "eMAR 護理實際給藥紀錄",
    ehrSystemEn: "Bedside eMAR",
    count: 6,
    fieldsZh: "實際刷條碼給藥時間戳記、實給劑數與轉床後停止給藥狀態",
    fieldsEn: "Barcode administration timestamps, doses given, stopped status",
    sampleJson: `{
  "resourceType": "MedicationAdministration",
  "id": "mar-ord-07",
  "status": "stopped",
  "statusReason": [{ "text": "Superseded upon transfer to Oncology Ward 8B" }],
  "request": { "reference": "MedicationRequest/mr-ord-07" },
  "effectivePeriod": { "start": "2026-03-14T21:45:00+08:00", "end": "2026-03-15T06:00:00+08:00" }
}`,
  },
  {
    key: "Condition",
    ehrSystemZh: "ICD-10 診斷清單",
    ehrSystemEn: "ICD-10 Problem List",
    count: 7,
    fieldsZh: "ICD-10-CM 代碼與 onsetDateTime（依 Trial Day 1 區分 MH 與 AE）",
    fieldsEn: "ICD-10-CM code & onsetDateTime separating baseline MH vs. new AE",
    sampleJson: `{
  "resourceType": "Condition",
  "id": "cond-uti-20260314",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/Condition-twcore"] },
  "code": {
    "coding": [{ "system": "http://hl7.org/fhir/sid/icd-10-cm", "code": "N39.0", "display": "Urinary tract infection" }]
  },
  "onsetDateTime": "2026-03-14"
}`,
  },
  {
    key: "Observation",
    ehrSystemZh: "檢驗與生命徵象",
    ehrSystemEn: "Labs & Vitals",
    count: 5,
    fieldsZh: "BP、體溫、WBC、血鉀 K+ 數值與異常旗標（佐證調藥與 AE）",
    fieldsEn: "BP, BT, WBC, K+ values & high/low flags corroborating titrations & AEs",
    sampleJson: `{
  "resourceType": "Observation",
  "id": "obs-bp-20260310",
  "code": { "coding": [{ "system": "http://loinc.org", "code": "85354-9", "display": "Blood pressure panel" }] },
  "effectiveDateTime": "2026-03-10T14:20:00+08:00",
  "valueString": "168/98 mmHg",
  "interpretation": [{ "coding": [{ "code": "H", "display": "High" }] }]
}`,
  },
  {
    key: "DocumentReference",
    ehrSystemZh: "門診／住院 SOAP 病歷",
    ehrSystemEn: "SOAP Clinical Notes",
    count: 7,
    fieldsZh: "客觀臨床敘述文字（供院內本地端小模型進行日期錨定佐證檢索）",
    fieldsEn: "Objective clinical text for on-premise date-anchored NLP retrieval",
    sampleJson: `{
  "resourceType": "DocumentReference",
  "id": "doc-er-20260314",
  "type": { "text": "Emergency Department Progress Note" },
  "date": "2026-03-14T21:30:00+08:00",
  "description": "S: Fever with chills, dysuria. O: BT 38.8C, WBC 13.8k. A: Acute UTI."
}`,
  },
];

const REDCAP_PAYLOAD_SAMPLE = `[
  {
    "record_id": "SUBJ-ONCO-0104",
    "redcap_repeat_instrument": "concomitant_medications",
    "redcap_repeat_instance": 1,
    "cmtrt": "Panadol 500mg Tab",
    "cmdecod": "ACETAMINOPHEN",
    "cmclascd": "N02BE01",
    "cmindc": "Urinary tract infection",
    "cmcat_link": "AE",
    "cmstdtc": "2026-03-14",
    "cmendtc": "2026-03-19",
    "hitl_verified_by": "CRN_SESSION_01",
    "reconciliation_note": "Merged ER->8B bed-transfer duplicate via Encounter + eMAR"
  }
]`;

const CDISC_ODM_SAMPLE = `<ItemGroupData ItemGroupOID="IG.CM" ItemGroupRepeatKey="1">
  <ItemData ItemOID="CM.CMTRT" Value="Panadol 500mg Tab"/>
  <ItemData ItemOID="CM.CMDECOD" Value="ACETAMINOPHEN"/>
  <ItemData ItemOID="CM.CMCLASCD" Value="N02BE01"/>
  <ItemData ItemOID="CM.CMINDC" Value="Urinary tract infection"/>
  <ItemData ItemOID="CM.CMSTDTC" Value="2026-03-14"/>
  <ItemData ItemOID="CM.CMENDTC" Value="2026-03-19"/>
</ItemGroupData>`;

export const TaiwanFhirDeploymentPreview: React.FC<Props> = ({ lang }) => {
  const [simStep, setSimStep] = useState<0 | 1 | 2 | 3>(0);
  const [selectedResource, setSelectedResource] = useState<FhirResourceKey>("Encounter");
  const [edcFormat, setEdcFormat] = useState<"redcap" | "odm">("redcap");

  const activeResObj = FHIR_RESOURCES.find((r) => r.key === selectedResource) || FHIR_RESOURCES[0];

  return (
    <div id="taiwan-deployment" className="border-t border-slate-200 pt-10 space-y-8">
      {/* Section Heading */}
      <div className="max-w-4xl">
        <h2 className="text-xl font-bold tracking-tight text-slate-900">
          {lang === "zh"
            ? "台灣醫院系統導入藍圖與 SMART on FHIR 概念試用"
            : "Taiwan Hospital Integration Roadmap & SMART on FHIR Sidecar Preview"}
        </h2>
        <p className="mt-2 text-sm leading-7 text-slate-600">
          {lang === "zh"
            ? "考量台灣醫學中心之資訊安全、《個人資料保護法》與衛福部《醫療機構電子病歷製作及管理辦法》（2022 年修正後雖有條件開放具資安認證之雲端架構，仍須嚴格落實存取控管與病患隱私保護），本系統規劃採「院內單機批次匯入（階段一）→ 衛福部 TW Core FHIR IG 與 SMART on FHIR 掛載（階段二）→ 院內 On-Premise 微調模型與 IRB 驗證（階段三）」三階段漸進落地。"
            : "Respecting Taiwan hospital intranet security, PDPA governance, and MOHW EMR regulations (conditional cloud use requires strict security accreditation and access controls), clinical deployment follows a 3-phase path: (1) On-premise HIS/PharmaCloud CSV adapter, (2) MOHW TW Core FHIR IG + SMART on FHIR sidecar integration, and (3) IRB-approved on-premise fine-tuning."}
        </p>
      </div>

      {/* Table 5: TW Core FHIR Mapping & 3-Phase Roadmap */}
      <div>
        <div className="mb-2 text-xs font-semibold text-slate-800">
          {lang === "zh"
            ? "Table 5. 台灣醫院六大電子病歷來源與衛福部 TW Core FHIR IG 資源對應表"
            : "Table 5. Mapping Hospital EHR Tables to Taiwan MOHW TW Core FHIR IG Resources"}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-800">
                <th className="py-2 pr-3">{lang === "zh" ? "模型所需 EHR 資料" : "Required EHR Table"}</th>
                <th className="py-2 px-3">{lang === "zh" ? "對應 TW Core FHIR Resource" : "TW Core FHIR Resource"}</th>
                <th className="py-2 pl-3">{lang === "zh" ? "對接關鍵欄位與用途" : "Key Fields & Reconciliation Role"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 border-b border-slate-900 text-slate-700">
              {FHIR_RESOURCES.map((r) => (
                <tr key={r.key}>
                  <td className="py-2 pr-3 font-medium text-slate-900">
                    {lang === "zh" ? r.ehrSystemZh : r.ehrSystemEn}
                  </td>
                  <td className="py-2 px-3 font-mono font-semibold text-slate-800">{r.key}</td>
                  <td className="py-2 pl-3 text-slate-600">{lang === "zh" ? r.fieldsZh : r.fieldsEn}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Concise 3-Phase Deployment Bullets */}
        <ul className="mt-4 list-disc space-y-1.5 pl-5 text-xs leading-6 text-slate-700">
          <li>
            <strong className="text-slate-900">
              {lang === "zh" ? "階段一（短期零 IT 改動）：" : "Phase 1 (Immediate On-Premise Batch): "}
            </strong>
            {lang === "zh"
              ? "研究護理師於院內電腦匯出 HIS 報表與健保雲端藥歷（NHI PharmaCloud），透過欄位轉接器＋食藥署 10 碼健保藥碼 ↔ WHO ATC 字典於本地端離線核對。"
              : "Export HIS reports and NHI PharmaCloud tables on hospital intranet computers; run offline via schema adapter + TFDA 10-digit NHI-to-ATC mapping."}
          </li>
          <li>
            <strong className="text-slate-900">
              {lang === "zh" ? "階段二（中期標準化整合）：" : "Phase 2 (TW Core FHIR + SMART on FHIR): "}
            </strong>
            {lang === "zh"
              ? "以 SMART on FHIR Sidecar App 掛載於 HIS 側欄，經院內 OAuth2 授權自動拉取上述 6 種 FHIR 資源，確認後透過 REDCap API 或 HL7 Vulcan（CDISC ODM）回寫 EDC。"
              : "Launch as an authorized SMART on FHIR sidecar inside HIS to fetch the 6 FHIR resources automatically, then push CRN-verified rows to EDC via REDCap API or HL7 Vulcan (CDISC ODM)."}
          </li>
          <li>
            <strong className="text-slate-900">
              {lang === "zh" ? "階段三（合規與進階模型）：" : "Phase 3 (Governance & On-Premise LLM): "}
            </strong>
            {lang === "zh"
              ? "維持「研究護理師文書輔助與草稿比對（HITL）」定位，未來正式醫院導入須搭配院內 SSO 權限分離（CRN 草稿 → PI 醫療簽章）與後端不可竄改稽核軌跡以符合 GCP／21 CFR Part 11，並於 IRB 核准後在院內 GPU 微調開源醫學語言模型。"
              : "Maintain HITL administrative transcription scope; production hospital rollout requires SSO RBAC (CRN draft -> PI medical sign-off) and backend immutable audit logging for GCP / 21 CFR Part 11, paired with IRB-approved on-premise LoRA fine-tuning."}
          </li>
        </ul>
      </div>

      {/* Interactive SMART on FHIR Sidecar Prototype Preview */}
      <div className="border border-slate-200 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Interactive Concept Preview
            </div>
            <h3 className="text-sm font-bold text-slate-900">
              {lang === "zh"
                ? "SMART on FHIR 院內側欄外掛（Sidecar）× EDC 端對端流程試用預覽"
                : "SMART on FHIR HIS Sidecar × EDC End-to-End Interactive Preview"}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {lang === "zh"
                ? "以下模擬實際部署在醫院 HIS 畫面右側的授權外掛操作流程——依序點擊步驟按鈕，實際查看 FHIR 資源拉取與 EDC 回寫格式。"
                : "Simulates how the authorized sidecar operates beside a hospital HIS chart. Click through the 3 steps to inspect TW Core FHIR payloads and EDC sync output."}
            </p>
          </div>
          {simStep > 0 && (
            <button
              type="button"
              onClick={() => setSimStep(0)}
              className="text-xs font-medium text-slate-500 underline underline-offset-2 hover:text-slate-900"
            >
              {lang === "zh" ? "重設模擬" : "Reset simulation"}
            </button>
          )}
        </div>

        {/* Live Harvard SMART Launcher Direct Test Banner */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
          <div className="text-slate-700">
            <strong className="text-slate-900">
              {lang === "zh" ? "支援真實 SMART on FHIR R4 沙盒啟動：" : "Live SMART on FHIR R4 Sandbox Ready: "}
            </strong>
            <span>
              {lang === "zh"
                ? "在哈佛 SMART Launcher 將 App Launch URL 填入 "
                : "Paste this App Launch URL into Harvard SMART Launcher: "}
            </span>
            <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-900 border border-slate-200">
              {typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}` : "http://127.0.0.1:4173/"}
            </code>
          </div>
          <a
            href="https://launch.smarthealthit.org/"
            target="_blank"
            rel="noreferrer"
            className="rounded border border-slate-900 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-900 hover:bg-slate-100"
          >
            {lang === "zh" ? "開啟哈佛 SMART Launcher ↗" : "Open SMART Launcher ↗"}
          </a>
        </div>

        {/* Split Mockup: Left = Hospital HIS Chart | Right = SMART on FHIR Sidecar */}
        <div className="mt-4 grid gap-5 lg:grid-cols-12">
          {/* Left: Simulated Hospital HIS Context */}
          <div className="border border-slate-200 bg-slate-50/60 p-4 lg:col-span-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="font-mono text-[11px] font-bold text-slate-700">
                HOSPITAL HIS (Intranet)
              </span>
              <span className="font-mono text-[10px] text-slate-500">OAuth2 Context</span>
            </div>

            <div className="mt-3 space-y-2 text-xs text-slate-700">
              <div>
                <span className="text-slate-500">{lang === "zh" ? "目前開啟病歷：" : "Active Chart: "}</span>
                <strong className="font-mono text-slate-900">SUBJ-ONCO-0104</strong>
              </div>
              <div>
                <span className="text-slate-500">{lang === "zh" ? "臨床試驗案號：" : "Trial Protocol: "}</span>
                <span className="font-mono text-slate-800">ONCO-PHASE3-2026 (Day 1: 2026-03-01)</span>
              </div>
              <div>
                <span className="text-slate-500">{lang === "zh" ? "住院動態：" : "Encounter: "}</span>
                <span>ER → Ward 5A → Ward 8B → Discharge (03-21)</span>
              </div>
              <div>
                <span className="text-slate-500">{lang === "zh" ? "授權範圍：" : "SMART Scopes: "}</span>
                <span className="font-mono text-[10px] text-slate-600">
                  patient/MedicationRequest.read · Encounter.read · Condition.read · Observation.read
                </span>
              </div>
            </div>

            {/* 3-Step Interactive Trigger Buttons */}
            <div className="mt-5 space-y-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setSimStep(1)}
                className={`w-full rounded border px-3 py-2 text-left text-xs font-medium transition ${
                  simStep >= 1
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-900 bg-white text-slate-900 hover:bg-slate-100"
                }`}
              >
                {lang === "zh"
                  ? "Step 1. 啟動 SMART on FHIR 外掛並拉取 6 種院內 FHIR 資源"
                  : "Step 1. Launch SMART on FHIR & Fetch 6 TW Core Resources"}
              </button>

              <button
                type="button"
                disabled={simStep < 1}
                onClick={() => setSimStep(2)}
                className={`w-full rounded border px-3 py-2 text-left text-xs font-medium transition ${
                  simStep >= 2
                    ? "border-slate-900 bg-slate-900 text-white"
                    : simStep === 1
                    ? "border-slate-400 bg-white text-slate-900 hover:border-slate-900"
                    : "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                }`}
              >
                {lang === "zh"
                  ? "Step 2. 院內本地端執行 4 階段核對並由研究護理師確認（HITL）"
                  : "Step 2. Run On-Premise 4-Stage Reconciliation & CRN HITL Sign-off"}
              </button>

              <button
                type="button"
                disabled={simStep < 2}
                onClick={() => setSimStep(3)}
                className={`w-full rounded border px-3 py-2 text-left text-xs font-medium transition ${
                  simStep >= 3
                    ? "border-slate-900 bg-slate-900 text-white"
                    : simStep === 2
                    ? "border-slate-400 bg-white text-slate-900 hover:border-slate-900"
                    : "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                }`}
              >
                {lang === "zh"
                  ? "Step 3. 透過 REDCap API / HL7 Vulcan 回寫臨床試驗 EDC"
                  : "Step 3. Sync Verified ConMed to EDC via REDCap API / HL7 Vulcan"}
              </button>
            </div>
          </div>

          {/* Right: Live Sidecar App Panel */}
          <div className="border border-slate-200 bg-white p-4 lg:col-span-7">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="font-mono text-[11px] font-bold text-slate-900">
                ConMed-Reconciler Sidecar App (On-Premise)
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                {simStep === 0 && (lang === "zh" ? "待啟動" : "Idle")}
                {simStep === 1 && "FHIR R4 Fetched (55 resources)"}
                {simStep === 2 && "HITL Verified (14 EDC rows)"}
                {simStep === 3 && "EDC Synced (HTTP 200 OK)"}
              </span>
            </div>

            {simStep === 0 && (
              <div className="flex h-64 flex-col items-center justify-center text-center text-xs text-slate-500">
                <p className="max-w-sm leading-6">
                  {lang === "zh"
                    ? "請點擊左側「Step 1. 啟動 SMART on FHIR 外掛」，模擬研究護理師在醫院 HIS 病歷旁一鍵拉取資料、核對並回寫 EDC 的完整過程。"
                    : "Click 'Step 1' on the left to simulate launching the authorized SMART on FHIR sidecar beside the patient chart."}
                </p>
              </div>
            )}

            {simStep === 1 && (
              <div className="mt-3 space-y-3">
                <div className="text-xs text-slate-700">
                  {lang === "zh"
                    ? "已透過院內 FHIR Server（TW Core IG）拉取以下 6 類資源，點選任一項目可檢視實際 FHIR R4 JSON 結構："
                    : "Fetched 6 TW Core FHIR R4 resource types from hospital FHIR server. Click any resource to inspect its JSON structure:"}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {FHIR_RESOURCES.map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => setSelectedResource(r.key)}
                      className={`rounded border px-2 py-1 font-mono text-[11px] ${
                        selectedResource === r.key
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
                      }`}
                    >
                      {r.key} ({r.count})
                    </button>
                  ))}
                </div>
                <pre className="max-h-52 overflow-auto border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800">
                  {activeResObj.sampleJson}
                </pre>
              </div>
            )}

            {simStep === 2 && (
              <div className="mt-3 space-y-3 text-xs">
                <div className="border-l-2 border-slate-900 bg-slate-50 px-3 py-2 text-slate-800">
                  {lang === "zh"
                    ? "院內離線引擎已自動完成 4 階段核對：22 筆原始醫囑 → 排除 3 筆非 ConMed（試驗藥／沖管液）→ 交叉比對 Encounter 轉床與 eMAR 給藥後整併為 14 筆標準化 EDC ConMed。"
                    : "On-premise engine completed 4-stage reconciliation: 22 raw orders → 3 non-ConMed excluded → 14 standardized EDC ConMed rows verified across Encounter & eMAR."}
                </div>

                <table className="w-full border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="border-y border-slate-300 text-slate-600">
                      <th className="py-1.5 pr-2">CMTRT → CMDECOD (ATC)</th>
                      <th className="py-1.5 px-2">Span</th>
                      <th className="py-1.5 px-2">Link</th>
                      <th className="py-1.5 pl-2">HITL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    <tr>
                      <td className="py-1.5 pr-2">Panadol 500mg → ACETAMINOPHEN (N02BE01)</td>
                      <td className="py-1.5 px-2">03-14 ~ 03-19</td>
                      <td className="py-1.5 px-2 font-bold text-red-700">AE</td>
                      <td className="py-1.5 pl-2 font-semibold text-slate-900">✓ Verified</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-2">Augmentin 1g → AMOXICILLIN/CLAV (J01CR02)</td>
                      <td className="py-1.5 px-2">03-15 ~ 03-23</td>
                      <td className="py-1.5 px-2 font-bold text-red-700">AE</td>
                      <td className="py-1.5 pl-2 font-semibold text-slate-900">✓ Verified</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-2">Norvasc 5mg → AMLODIPINE (C08CA01)</td>
                      <td className="py-1.5 px-2">02-05 ~ 03-09</td>
                      <td className="py-1.5 px-2 text-slate-700">MH</td>
                      <td className="py-1.5 pl-2 font-semibold text-slate-900">✓ Verified</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-2">Norvasc 10mg → AMLODIPINE (C08CA01)</td>
                      <td className="py-1.5 px-2">03-10 ~ 04-06</td>
                      <td className="py-1.5 px-2 font-semibold text-amber-700">Pending PI (Worsening HTN?)</td>
                      <td className="py-1.5 pl-2 font-semibold text-amber-700">PI Review</td>
                    </tr>
                  </tbody>
                </table>
                <div className="text-[11px] text-slate-500">
                  {lang === "zh"
                    ? "已附加本機工作階段審核紀錄原型（正式醫院導入須整合後端 21 CFR Part 11 不可竄改簽章），可點擊左側 Step 3 模擬回寫至 EDC。"
                    : "Session review activity log prototype attached (production deployment requires backend 21 CFR Part 11 sign-off). Click Step 3 to preview EDC sync."}
                </div>
              </div>
            )}

            {simStep === 3 && (
              <div className="mt-3 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-slate-900">
                    POST /edc/api/conmed → HTTP 200 OK (14 records synced · 0 errors)
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEdcFormat("redcap")}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                        edcFormat === "redcap"
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-300 bg-white text-slate-600"
                      }`}
                    >
                      REDCap API JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => setEdcFormat("odm")}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                        edcFormat === "odm"
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-300 bg-white text-slate-600"
                      }`}
                    >
                      HL7 Vulcan / CDISC ODM XML
                    </button>
                  </div>
                </div>

                <pre className="max-h-52 overflow-auto border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800">
                  {edcFormat === "redcap" ? REDCAP_PAYLOAD_SAMPLE : CDISC_ODM_SAMPLE}
                </pre>

                <p className="text-[11px] text-slate-500">
                  {lang === "zh"
                    ? "註：此處為端對端資料流互動概念預覽，展示實際回寫 EDC 所需之標準欄位結構（保留 CMTRT 原始藥名、轉換 CMDECOD／ATC 並附帶人工核對軌跡）。"
                    : "Note: Concept simulation illustrating the exact standardized payload synced to EDC (preserving CMTRT alongside CMDECOD/ATC and HITL audit metadata)."}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
