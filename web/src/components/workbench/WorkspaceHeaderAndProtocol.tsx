/**
 * Top Workspace Header: Case Switcher, CSV Upload/Templates, SMART Notices,
 * Trial Day 1 / Carryover Controls, Patient Summary, and Protocol Rules Configurator.
 */

import React, { useRef, useState } from "react";
import { TrialProtocolConfig } from "../../domain";
import { SAMPLE_MIMIC_IV_CSV, SAMPLE_UPLOAD_CSV, downloadTextFile } from "../../adapters";
import {
  COMMON_PREMED_CANDIDATES,
  LONGITUDINAL_CASES,
  LongitudinalCase,
  PatientWorkspaceState,
} from "../../hooks";
import { Lang, TRANSLATIONS } from "../../i18n/translations";

interface Props {
  lang: Lang;
  state: PatientWorkspaceState;
  smartStatus: string | null;
  smartError: string | null;
  onLoadCase: (lc: LongitudinalCase) => void;
  onCsvFile: (file: File) => void;
  onSelectCsvSubject: (idx: number) => void;
  onProtocolFile: (file: File) => void;
  onTrialDay1Change: (val: string) => void;
  onCarryoverModeChange: (mode: "carryover" | "split") => void;
  onTogglePremed: (ing: string) => void;
  onAddCustomPremed: (raw: string) => void;
  onPatchProtocol: (patch: Partial<TrialProtocolConfig>, reason: string) => void;
}

export const WorkspaceHeaderAndProtocol: React.FC<Props> = ({
  lang,
  state,
  smartStatus,
  smartError,
  onLoadCase,
  onCsvFile,
  onSelectCsvSubject,
  onProtocolFile,
  onTrialDay1Change,
  onCarryoverModeChange,
  onTogglePremed,
  onAddCustomPremed,
  onPatchProtocol,
}) => {
  const t = TRANSLATIONS[lang];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const protocolInputRef = useRef<HTMLInputElement | null>(null);
  const [customPremedInput, setCustomPremedInput] = useState("");
  const { protocolConfig } = state;

  const submitCustomPremed = () => {
    if (!customPremedInput.trim()) return;
    onAddCustomPremed(customPremedInput);
    setCustomPremedInput("");
  };

  return (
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
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onCsvFile(file);
              e.target.value = "";
            }}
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
            onClick={() => downloadTextFile("sample_hospital_orders.csv", SAMPLE_UPLOAD_CSV, "text/csv;charset=utf-8")}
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
      {state.uploadNotice && (
        <div className="mt-3 border-l-2 border-slate-900 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          {state.uploadNotice}
        </div>
      )}

      {state.externalSourceMeta ? (
        <div className="mt-4 border border-slate-900 bg-slate-50/70 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-900">
                {state.externalSourceMeta.kind === "smart-fhir"
                  ? lang === "zh"
                    ? "[目前資料來源：SMART on FHIR R4 實機連線]"
                    : "[ACTIVE SOURCE: LIVE SMART ON FHIR R4]"
                  : lang === "zh"
                  ? "[目前資料來源：本地 CSV 匯入]"
                  : "[ACTIVE SOURCE: LOCAL CSV IMPORT]"}
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900">
                {lang === "zh" ? state.externalSourceMeta.titleZh : state.externalSourceMeta.titleEn}
              </div>
              <div className="mt-1 text-xs text-slate-600">
                {lang === "zh" ? state.externalSourceMeta.subtitleZh : state.externalSourceMeta.subtitleEn}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {state.externalSourceMeta.kind === "csv" && state.csvSubjects.length > 1 && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                  <span className="font-medium">{lang === "zh" ? "隔離受試者：" : "Isolated Subject:"}</span>
                  <select
                    value={state.activeCsvSubjectIdx}
                    onChange={(e) => onSelectCsvSubject(Number(e.target.value))}
                    className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900"
                  >
                    {state.csvSubjects.map((s, idx) => (
                      <option key={s.maskedCode} value={idx}>
                        {s.maskedCode} ({s.orders.length} orders)
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                onClick={() => onLoadCase(LONGITUDINAL_CASES[0])}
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
              const active = state.activeCaseId === lc.id;
              return (
                <button
                  type="button"
                  key={lc.id}
                  onClick={() => onLoadCase(lc)}
                  className={`rounded border p-3.5 text-left transition ${
                    active ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white hover:border-slate-400"
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{lang === "zh" ? lc.title_zh : lc.title_en}</span>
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
          <strong className="font-mono text-slate-900">{state.patientCode}</strong>
          <span className="ml-2 text-slate-500">{lang === "zh" ? state.demographics.zh : state.demographics.en}</span>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5 font-medium text-slate-700">
            <span>{t.trialDay1Label}</span>
            <input
              type="date"
              value={state.trialDay1}
              onChange={(e) => onTrialDay1Change(e.target.value)}
              className="rounded border border-slate-300 px-2 py-0.5 font-mono text-xs text-slate-800"
            />
          </label>
          <div className="flex items-center gap-1.5">
            {(["carryover", "split"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onCarryoverModeChange(mode)}
                className={`rounded border px-2 py-0.5 text-xs ${
                  state.carryoverMode === mode
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-600"
                }`}
              >
                {mode === "carryover" ? t.modeCarryover : t.modeSplit}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Patient Clinical Course Summary */}
      <div className="mt-3 border-l-2 border-slate-900 bg-slate-50/50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
        <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-900">
          {lang === "zh" ? "病人病史與本次就診摘要" : "Patient History & Current Visit Summary"}
        </div>
        <div className="whitespace-pre-line">{lang === "zh" ? state.clinicalCourse.zh : state.clinicalCourse.en}</div>
      </div>

      {/* Trial Protocol Rules Configurator */}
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
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onProtocolFile(file);
                e.target.value = "";
              }}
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
          {Array.from(new Set([...COMMON_PREMED_CANDIDATES, ...protocolConfig.premed_ingredients])).map((ing) => {
            const checked = protocolConfig.premed_ingredients.includes(ing);
            return (
              <label key={ing} className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-slate-800">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onTogglePremed(ing)}
                  className="accent-slate-900"
                />
                <span className={checked ? "font-semibold text-slate-900" : "text-slate-400"}>{ing}</span>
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
                  submitCustomPremed();
                }
              }}
              placeholder={lang === "zh" ? "新增標準成分..." : "Add CMDECOD..."}
              className="w-32 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] focus:border-slate-900 focus:outline-none"
            />
            <button
              type="button"
              onClick={submitCustomPremed}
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
                  onPatchProtocol({ ctcae_min_ae_grade: nextGrade }, `CTCAE threshold changed to Grade >= ${nextGrade}`);
                }}
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-800"
              >
                <option value={2}>
                  {lang === "zh"
                    ? "Grade ≥ 2（處方醫療介入／住院）判 AE，Grade 1 / PRN 待 PI 判定"
                    : "Grade ≥ 2 (Rx/Hospitalization) → AE; Grade 1/PRN → Pending PI"}
                </option>
                <option value={1}>
                  {lang === "zh" ? "Grade ≥ 1（含輕微／PRN）一律自動通報 AE" : "Grade ≥ 1 (including mild/PRN) → Auto-flag AE"}
                </option>
              </select>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={protocolConfig.exclude_index_disease_therapy !== false}
                onChange={(e) =>
                  onPatchProtocol({ exclude_index_disease_therapy: e.target.checked }, "Index malignancy chemo rule toggled")
                }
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
              onChange={(e) =>
                onPatchProtocol({ require_same_day_as_ip: e.target.checked }, "Protocol Pre-med same-day IP check toggled")
              }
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
  );
};
