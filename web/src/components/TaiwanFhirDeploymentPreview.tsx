/**
 * Taiwan Hospital Deployment Blueprint, Live HL7 FHIR R4 × TW Core IG Validator,
 * and SMART on FHIR (EHR Launch + Standalone Launch) Console.
 */

import React, { useMemo, useState } from "react";
import { TwCoreValidationResult, validateTwCoreBundle, validateTwCoreResource } from "../domain";
import { DEFAULT_SMART_SANDBOX_ISS, initiateSmartStandaloneLaunch } from "../engine/smartFhirClient";
import { Lang } from "../i18n/translations";

interface Props {
  lang: Lang;
}

type FhirResourceKey =
  | "MedicationRequest"
  | "MedicationStatement"
  | "Encounter"
  | "MedicationAdministration"
  | "Condition"
  | "Observation"
  | "DocumentReference";

const FHIR_RESOURCES: Array<{
  key: FhirResourceKey;
  ehrSystemZh: string;
  ehrSystemEn: string;
  fieldsZh: string;
  fieldsEn: string;
  sampleJson: string;
}> = [
  {
    key: "MedicationRequest",
    ehrSystemZh: "CPOE 醫囑與領藥",
    ehrSystemEn: "CPOE Prescriptions",
    fieldsZh: "健保 10 碼 (NHI) / WHO ATC / RxNorm、劑量、頻次、給藥天數",
    fieldsEn: "NHI 10-digit / WHO ATC / RxNorm coding[], dose, frequency, days supply",
    sampleJson: `{
  "resourceType": "MedicationRequest",
  "id": "mr-ord-14",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/MedicationRequest-twcore"] },
  "status": "active",
  "intent": "order",
  "subject": { "reference": "Patient/SUBJ-ONCO-0104" },
  "medicationCodeableConcept": {
    "text": "Panadol 500mg Tab",
    "coding": [
      { "system": "https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw", "code": "AC32917100", "display": "Panadol 500mg" },
      { "system": "http://www.whocc.no/atc", "code": "N02BE01", "display": "ACETAMINOPHEN" },
      { "system": "http://www.nlm.nih.gov/research/umls/rxnorm", "code": "161", "display": "Acetaminophen" }
    ]
  },
  "authoredOn": "2026-03-15T10:30:00+08:00",
  "dispenseRequest": { "expectedSupplyDuration": { "value": 5, "unit": "d" } }
}`,
  },
  {
    key: "MedicationStatement",
    ehrSystemZh: "既有／院外自備用藥（PharmaCloud）",
    ehrSystemEn: "External / Home Medications",
    fieldsZh: "收納病患自訴或健保雲端藥歷（PharmaCloud）之既有併用藥起訖期間",
    fieldsEn: "Captures baseline home meds or NHI PharmaCloud external prescriptions",
    sampleJson: `{
  "resourceType": "MedicationStatement",
  "id": "ms-home-01",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/MedicationStatement-twcore"] },
  "status": "active",
  "subject": { "reference": "Patient/SUBJ-ONCO-0104" },
  "medicationCodeableConcept": {
    "text": "Norvasc 5mg Tab",
    "coding": [
      { "system": "http://www.whocc.no/atc", "code": "C08CA01", "display": "AMLODIPINE" },
      { "system": "http://www.nlm.nih.gov/research/umls/rxnorm", "code": "17767", "display": "Amlodipine" }
    ]
  },
  "effectivePeriod": { "start": "2026-02-05" }
}`,
  },
  {
    key: "Encounter",
    ehrSystemZh: "ADT 入出院與轉床鏈",
    ehrSystemEn: "ADT Bed-Transfer Chain",
    fieldsZh: "完整展開 location[]（急診 → 5A 病房 → 8B 病房）轉床與出院時間",
    fieldsEn: "Expands full location[] transfer chain (ER → Ward 5A → Ward 8B) & discharge",
    sampleJson: `{
  "resourceType": "Encounter",
  "id": "enc-20260314-onco",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/Encounter-twcore"] },
  "status": "finished",
  "class": { "system": "http://terminology.hl7.org/CodeSystem/v3-ActCode", "code": "IMP", "display": "inpatient encounter" },
  "subject": { "reference": "Patient/SUBJ-ONCO-0104" },
  "period": { "start": "2026-03-14T21:15:00+08:00", "end": "2026-03-21T14:00:00+08:00" },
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
    fieldsZh: "實際刷條碼給藥時間戳記、實給劑數與轉床後停止給藥狀態",
    fieldsEn: "Barcode administration timestamps, doses given, and stopped status",
    sampleJson: `{
  "resourceType": "MedicationAdministration",
  "id": "mar-ord-07",
  "status": "stopped",
  "subject": { "reference": "Patient/SUBJ-ONCO-0104" },
  "medicationCodeableConcept": { "text": "Panadol 500mg Tab" },
  "request": { "reference": "MedicationRequest/mr-ord-07" },
  "effectivePeriod": { "start": "2026-03-14T21:45:00+08:00", "end": "2026-03-15T06:00:00+08:00" }
}`,
  },
  {
    key: "Condition",
    ehrSystemZh: "ICD-10 診斷清單",
    ehrSystemEn: "ICD-10 Problem List",
    fieldsZh: "直讀 ICD-10-CM coding[] 與 onsetDateTime（依 Trial Day 1 區分 MH 與 AE）",
    fieldsEn: "Reads ICD-10-CM coding[] & onsetDateTime separating MH vs. new AE",
    sampleJson: `{
  "resourceType": "Condition",
  "id": "cond-uti-20260314",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/Condition-twcore"] },
  "clinicalStatus": { "coding": [{ "system": "http://terminology.hl7.org/CodeSystem/condition-clinical", "code": "active" }] },
  "subject": { "reference": "Patient/SUBJ-ONCO-0104" },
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
    fieldsZh: "直讀 LOINC 編碼（BP 85354-9 / K+ 2823-3 / BT 8310-5）與異常旗標",
    fieldsEn: "Reads LOINC coding[] (BP 85354-9 / K+ 2823-3 / BT 8310-5) & flags",
    sampleJson: `{
  "resourceType": "Observation",
  "id": "obs-bp-20260310",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/Observation-bloodPressure-twcore"] },
  "status": "final",
  "subject": { "reference": "Patient/SUBJ-ONCO-0104" },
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
    fieldsZh: "解碼 base64 UTF-8 純文字病歷附件，提供本機日期錨定檢索佐證",
    fieldsEn: "Decodes base64 UTF-8 text attachments for local date-anchored retrieval",
    sampleJson: `{
  "resourceType": "DocumentReference",
  "id": "doc-er-20260314",
  "meta": { "profile": ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/DocumentReference-twcore"] },
  "status": "current",
  "type": { "text": "Emergency Department Progress Note" },
  "subject": { "reference": "Patient/SUBJ-ONCO-0104" },
  "date": "2026-03-14T21:30:00+08:00",
  "content": [{
    "attachment": {
      "contentType": "text/plain; charset=utf-8",
      "data": "UzogRmV2ZXIgd2l0aCBjaGlsbHMsIGR5c3VyaWEuIE86IEJUIDM4LjhDLCAgV0JDIDEzLjhrLiBBOiBBY3V0ZSBVVEku"
    }
  }]
}`,
  },
];

export const TaiwanFhirDeploymentPreview: React.FC<Props> = ({ lang }) => {
  const [selectedResource, setSelectedResource] = useState<FhirResourceKey>("MedicationRequest");
  const [customJson, setCustomJson] = useState<string>(FHIR_RESOURCES[0].sampleJson);
  const [standaloneIss, setStandaloneIss] = useState<string>(DEFAULT_SMART_SANDBOX_ISS);
  const [standaloneErr, setStandaloneErr] = useState<string | null>(null);

  const handleSelectSample = (key: FhirResourceKey) => {
    setSelectedResource(key);
    const found = FHIR_RESOURCES.find((r) => r.key === key);
    if (found) setCustomJson(found.sampleJson);
  };

  // Live validation across all 7 built-in TW Core samples
  const bundleReport = useMemo(() => {
    const parsed = FHIR_RESOURCES.map((r) => JSON.parse(r.sampleJson));
    return validateTwCoreBundle(parsed);
  }, []);

  // Live validation of the editable JSON inspector buffer
  const liveInspectorValidation = useMemo<{
    parseError: string | null;
    result: TwCoreValidationResult | null;
  }>(() => {
    try {
      const parsed = JSON.parse(customJson);
      return { parseError: null, result: validateTwCoreResource(parsed) };
    } catch (err) {
      return { parseError: String((err as Error)?.message || err), result: null };
    }
  }, [customJson]);

  const handleStandaloneLaunch = async () => {
    setStandaloneErr(null);
    try {
      await initiateSmartStandaloneLaunch(standaloneIss.trim());
    } catch (err) {
      setStandaloneErr(String((err as Error)?.message || err));
    }
  };

  return (
    <div id="taiwan-deployment" className="border-t border-slate-200 pt-10 space-y-8">
      <div className="max-w-4xl">
        <h2 className="text-xl font-bold tracking-tight text-slate-900">
          {lang === "zh"
            ? "HL7 FHIR R4 × 衛福部 TW Core IG 即時驗證與 SMART on FHIR 導入"
            : "HL7 FHIR R4 × Taiwan TW Core IG Live Validator & SMART on FHIR Integration"}
        </h2>
        <p className="mt-2 text-sm leading-7 text-slate-600">
          {lang === "zh"
            ? "考量台灣醫學中心之資訊安全與《個人資料保護法》，本系統採「院內單機批次匯入 → 衛福部 TW Core FHIR IG 與 SMART on FHIR（支援 EHR Launch 與 Standalone Launch、自動分頁與白名單重驗）→ 院內 On-Premise 模型與 IRB 驗證」三階段落地。"
            : "Designed for Taiwan hospital intranet governance: (1) On-premise HIS/PharmaCloud CSV adapter, (2) MOHW TW Core FHIR IG + SMART on FHIR (EHR Launch & Standalone Launch with paginated allowlist validation), and (3) IRB-approved on-premise evaluation."}
        </p>
      </div>

      {/* Table 5: 7 TW Core FHIR Resources + Live Validation Score */}
      <div>
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-800">
            {lang === "zh"
              ? "Table 5. 七大電子病歷來源與衛福部 TW Core FHIR IG 資源對應與即時合規狀態"
              : "Table 5. Mapping 7 Hospital EHR Sources to TW Core FHIR R4 Resources (Live Verified)"}
          </span>
          <span className="font-mono text-[11px] font-bold text-slate-900">
            TW Core Validator: {bundleReport.r4ValidResources}/{bundleReport.totalResources} R4 VALID ·{" "}
            {bundleReport.totalR4Errors} R4 Errors · {bundleReport.totalMustSupportMissing} Must-Support Missing
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-800">
                <th className="py-2 pr-3">{lang === "zh" ? "模型所需 EHR 資料" : "Required EHR Table"}</th>
                <th className="py-2 px-3">{lang === "zh" ? "TW Core FHIR Resource" : "TW Core FHIR Resource"}</th>
                <th className="py-2 px-3">{lang === "zh" ? "對接關鍵欄位與用途" : "Key Fields & Reconciliation Role"}</th>
                <th className="py-2 pl-3 text-right">{lang === "zh" ? "即時驗證" : "Live Check"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 border-b border-slate-900 text-slate-700">
              {FHIR_RESOURCES.map((r, idx) => {
                const res = bundleReport.results[idx];
                return (
                  <tr key={r.key}>
                    <td className="py-2 pr-3 font-medium text-slate-900">
                      {lang === "zh" ? r.ehrSystemZh : r.ehrSystemEn}
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold text-slate-800">{r.key}</td>
                    <td className="py-2 px-3 text-slate-600">{lang === "zh" ? r.fieldsZh : r.fieldsEn}</td>
                    <td className="py-2 pl-3 text-right font-mono text-[11px] whitespace-nowrap">
                      <span className={res?.r4Valid ? "font-bold text-slate-900" : "font-bold text-red-700"}>
                        {res?.r4Valid ? "R4 PASS" : `R4 FAIL (${res?.r4ErrorCount})`}
                      </span>
                      <span className="ml-1.5 text-slate-500">
                        MS {res?.twCoreMustSupportScore}/{res?.twCoreMustSupportTotal}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live TW Core FHIR R4 Validator + SMART on FHIR EHR/Standalone Launcher */}
      <div className="border border-slate-200 p-5 space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Live Zero-Dependency TW Core IG Validator
            </div>
            <h3 className="text-sm font-bold text-slate-900">
              {lang === "zh"
                ? "實時 HL7 FHIR R4 必填 × TW Core Must-Support 檢核器"
                : "Interactive HL7 FHIR R4 Required × TW Core Must-Support Validator"}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {lang === "zh"
                ? "可直接切換 7 類資源範本，或於左側編輯／貼上任何 FHIR JSON（例如刪除 intent、subject 或 meta.profile），右側將即時執行 twCoreValidator.ts 驗證。"
                : "Switch across 7 resource templates or edit/paste any FHIR R4 JSON on the left (e.g., remove intent, subject, or meta.profile) to watch twCoreValidator.ts run live."}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FHIR_RESOURCES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => handleSelectSample(r.key)}
                className={`rounded border px-2 py-1 font-mono text-[11px] ${
                  selectedResource === r.key
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
                }`}
              >
                {r.key}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left: Editable FHIR JSON Buffer */}
          <div className="lg:col-span-6">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-mono font-semibold text-slate-700">FHIR R4 JSON Payload (Editable)</span>
              <button
                type="button"
                onClick={() => handleSelectSample(selectedResource)}
                className="text-slate-500 underline underline-offset-2 hover:text-slate-900"
              >
                {lang === "zh" ? "還原範本" : "Reset sample"}
              </button>
            </div>
            <textarea
              value={customJson}
              onChange={(e) => setCustomJson(e.target.value)}
              rows={14}
              spellCheck={false}
              className="w-full rounded border border-slate-300 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800 focus:border-slate-900 focus:bg-white focus:outline-none"
            />
          </div>

          {/* Right: Real-Time Validation Results */}
          <div className="lg:col-span-6 border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="font-mono text-[11px] font-bold text-slate-900">
                twCoreValidator.ts — Live Diagnostics
              </span>
              {liveInspectorValidation.result && (
                <span
                  className={`font-mono text-[11px] font-bold ${
                    liveInspectorValidation.result.r4Valid ? "text-slate-900" : "text-red-700"
                  }`}
                >
                  {liveInspectorValidation.result.r4Valid
                    ? "R4 VALID"
                    : `R4 INVALID (${liveInspectorValidation.result.r4ErrorCount} errors)`}{" "}
                  · TW Core MS {liveInspectorValidation.result.twCoreMustSupportScore}/
                  {liveInspectorValidation.result.twCoreMustSupportTotal}
                </span>
              )}
            </div>

            {liveInspectorValidation.parseError ? (
              <div className="mt-3 border-l-2 border-red-600 bg-red-50 px-3 py-2 font-mono text-[11px] text-red-800">
                JSON Syntax Error: {liveInspectorValidation.parseError}
              </div>
            ) : (
              liveInspectorValidation.result && (
                <ul className="mt-3 divide-y divide-slate-100 text-[11px]">
                  {liveInspectorValidation.result.checks.map((ck, i) => (
                    <li key={i} className="flex items-start justify-between gap-2 py-1.5">
                      <div>
                        <span className="font-mono font-semibold text-slate-900">{ck.path}</span>
                        <span className="ml-1.5 font-mono text-[10px] text-slate-400">[{ck.level}]</span>
                        <div className="text-slate-600">{lang === "zh" ? ck.messageZh : ck.messageEn}</div>
                      </div>
                      <span
                        className={`font-mono text-[10px] font-bold whitespace-nowrap ${
                          ck.passed
                            ? "text-slate-900"
                            : ck.level === "R4_REQUIRED"
                            ? "text-red-700"
                            : "text-amber-700"
                        }`}
                      >
                        {ck.passed ? "PASS" : ck.level === "R4_REQUIRED" ? "R4 ERROR" : "MS MISSING"}
                      </span>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        </div>

        {/* SMART on FHIR EHR Launch + Standalone Launch Bar */}
        <div className="grid gap-3 border-t border-slate-200 pt-4 lg:grid-cols-12 text-xs">
          <div className="lg:col-span-6 border border-slate-200 bg-slate-50 p-3">
            <div className="font-semibold text-slate-900">
              {lang === "zh" ? "1. EHR Launch（哈佛 SMART Launcher）" : "1. SMART EHR Launch"}
            </div>
            <p className="mt-1 text-[11px] text-slate-600">
              {lang === "zh" ? "將 App Launch URL 填入 SMART Launcher：" : "Paste App Launch URL into SMART Launcher:"}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <code className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-900">
                {typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}` : "http://127.0.0.1:4173/"}
              </code>
              <a
                href="https://launch.smarthealthit.org/"
                target="_blank"
                rel="noreferrer"
                className="rounded border border-slate-900 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-900 hover:bg-slate-100"
              >
                {lang === "zh" ? "開啟 SMART Launcher ↗" : "Open SMART Launcher ↗"}
              </a>
            </div>
          </div>

          <div className="lg:col-span-6 border border-slate-200 bg-slate-50 p-3">
            <div className="font-semibold text-slate-900">
              {lang === "zh" ? "2. Standalone Launch（launch/patient 授權模式）" : "2. SMART Standalone Launch (launch/patient)"}
            </div>
            <div className="mt-1.5 flex gap-1.5">
              <input
                type="text"
                value={standaloneIss}
                onChange={(e) => setStandaloneIss(e.target.value)}
                placeholder="https://launch.smarthealthit.org/v/r4/fhir"
                className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-800"
              />
              <button
                type="button"
                onClick={handleStandaloneLaunch}
                className="rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
              >
                {lang === "zh" ? "啟動 Standalone" : "Launch Standalone"}
              </button>
            </div>
            {standaloneErr && <div className="mt-1 text-[11px] font-medium text-red-700">{standaloneErr}</div>}
          </div>
        </div>
      </div>
    </div>
  );
};
