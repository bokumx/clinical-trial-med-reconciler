/**
 * Stage 1: Raw EHR & FHIR R4 Data Inspector (CPOE, Pharmacy Dispense, ADT, eMAR, Dx/Labs/Proc/Allergy, SOAP).
 * Owns its own local ehrTab state so tab switches never re-render Stages 2-4.
 */

import React, { useState } from "react";
import {
  AdtTransfer,
  AllergyRecord,
  DiagnosisIcd10,
  DispenseRecord,
  EmarRecord,
  LabVitalRecord,
  ProcedureRecord,
  RawOrderInput,
} from "../../domain";
import { Lang } from "../../i18n/translations";

type EhrTab = "cpoe" | "dispense" | "adt" | "emar" | "dx_labs" | "soap";

interface Props {
  lang: Lang;
  orders: RawOrderInput[];
  dispenseRecords: DispenseRecord[];
  adtTransfers: AdtTransfer[];
  emarRecords: EmarRecord[];
  syncedDiagnoses: DiagnosisIcd10[];
  labsVitals: LabVitalRecord[];
  procedures: ProcedureRecord[];
  allergies: AllergyRecord[];
  clinicalNote: string;
  allowSoapSandboxEdit: boolean;
  onToggleSoapSandbox: () => void;
  onClinicalNoteChange: (val: string) => void;
}

export const Stage1EhrSourcesPanel: React.FC<Props> = ({
  lang,
  orders,
  dispenseRecords,
  adtTransfers,
  emarRecords,
  syncedDiagnoses,
  labsVitals,
  procedures,
  allergies,
  clinicalNote,
  allowSoapSandboxEdit,
  onToggleSoapSandbox,
  onClinicalNoteChange,
}) => {
  const [ehrTab, setEhrTab] = useState<EhrTab>("cpoe");

  const tabs: Array<{ id: EhrTab; label: string }> = [
    { id: "cpoe", label: lang === "zh" ? `CPOE 原始醫囑 (${orders.length})` : `Orders (${orders.length})` },
    { id: "dispense", label: lang === "zh" ? `藥局調劑紀錄 (${dispenseRecords.length})` : `Pharmacy Dispense (${dispenseRecords.length})` },
    { id: "adt", label: lang === "zh" ? `ADT 轉床動態 (${adtTransfers.length})` : `ADT / Encounter (${adtTransfers.length})` },
    { id: "emar", label: lang === "zh" ? `eMAR 護理給藥 (${emarRecords.length})` : `eMAR Logs (${emarRecords.length})` },
    {
      id: "dx_labs",
      label:
        lang === "zh"
          ? `診斷・檢驗・處置・過敏 (${syncedDiagnoses.length + labsVitals.length + procedures.length + allergies.length})`
          : `Dx / Labs / Proc / Allergy (${syncedDiagnoses.length + labsVitals.length + procedures.length + allergies.length})`,
    },
    { id: "soap", label: lang === "zh" ? "臨床 SOAP 病歷（唯讀原文）" : "SOAP Notes (Read-Only)" },
  ];

  return (
    <div className="border border-slate-200 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">Stage 1</div>
          <h3 className="text-sm font-bold text-slate-900">
            {lang === "zh"
              ? "原始電子病歷檢視（門診／急診／住院 HIS・FHIR 資料）"
              : "Raw EHR & FHIR R4 Inspector (OPD / ER / Inpatient Sources)"}
          </h3>
        </div>
        <div className="flex flex-wrap gap-1 border-b border-slate-200 text-xs">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setEhrTab(tab.id)}
              className={`border-b-2 px-3 py-1.5 text-xs font-medium transition ${
                ehrTab === tab.id ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"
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
                    <tr key={dp.dispense_id} className={dp.status === "RETURNED_TRANSFER" ? "bg-red-50/40" : ""}>
                      <td className="px-2 py-1.5 text-slate-500">{dp.dispense_id}</td>
                      <td className="px-2 py-1.5 font-semibold text-slate-900">{dp.order_id}</td>
                      <td className="px-2 py-1.5 text-slate-700">{dp.dispense_date}</td>
                      <td className="px-2 py-1.5 text-slate-700">{dp.quantity_days}d</td>
                      <td className={`px-2 py-1.5 font-semibold ${dp.status === "RETURNED_TRANSFER" ? "text-red-700" : "text-slate-700"}`}>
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
                    className={ev.event_type === "BED_TRANSFER" || ev.event_type === "DISCHARGE" ? "bg-red-50/40" : ""}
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
                    <td className={`px-2 py-1.5 font-semibold ${em.status === "STOPPED_AFTER_TRANSFER" ? "text-red-700" : "text-slate-700"}`}>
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
                      <td className="py-1.5 px-2 text-slate-700">{lang === "zh" ? dx.description_zh : dx.description}</td>
                      <td className="py-1.5 px-2 font-mono text-slate-600">{dx.onset_date}</td>
                      <td
                        className={`py-1.5 pl-2 font-mono font-semibold ${
                          dx.status === "NEW_AE" ? "text-red-700" : dx.status === "INDEX_DISEASE" ? "text-blue-700" : "text-slate-600"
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
                      <td className={`py-1.5 pl-2 font-mono font-bold ${lv.flag === "NORMAL" ? "text-slate-500" : "text-red-700"}`}>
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
                <p className="text-[11px] text-slate-400">{lang === "zh" ? "尚無紀錄處置項目。" : "No procedures recorded."}</p>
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
                          <div className="font-medium text-slate-900">{lang === "zh" ? pr.description_zh : pr.description}</div>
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
                <p className="text-[11px] text-slate-400">{lang === "zh" ? "尚無藥物過敏或不良反應通報。" : "No allergies recorded."}</p>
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
                        <td className="py-1.5 pr-2 font-mono text-slate-600 whitespace-nowrap">{al.recorded_date}</td>
                        <td className="py-1.5 px-2 text-slate-700">
                          <div className="font-medium text-slate-900">{al.substance}</div>
                          <div className="text-[10px] text-slate-500">{lang === "zh" ? al.reaction_zh : al.reaction}</div>
                        </td>
                        <td
                          className={`py-1.5 pl-2 font-mono font-bold ${
                            al.severity === "SEVERE" || al.severity === "MODERATE" ? "text-red-700" : "text-slate-600"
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
                onClick={onToggleSoapSandbox}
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
                if (allowSoapSandboxEdit) onClinicalNoteChange(e.target.value);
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
  );
};
