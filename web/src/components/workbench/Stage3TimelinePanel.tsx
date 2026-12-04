/**
 * Stage 3: Medication Timeline & Cross-System Discrepancy Proof (XAI).
 * Owns its own local timelineFilter, selectedAnomalyId, and expandedTraceIds state.
 */

import React, { useMemo, useState } from "react";
import { AnomalyType, ReconciliationResult } from "../../domain";
import { retrieveEvidenceSentences } from "../../engine/localNlpModel";
import { Lang, TRANSLATIONS } from "../../i18n/translations";
import { MedicationTimeline } from "../MedicationTimeline";

type TimelineFilter = "ALL" | "ANOMALIES" | "MH" | "AE" | "PENDING_PI_CS_NCS" | "PROPHYLAXIS";

interface Props {
  lang: Lang;
  reconciliation: ReconciliationResult;
  trialDay1: string;
  clinicalNote: string;
}

function renderHighlightedText(text: string, terms: string[]): React.ReactNode {
  if (!terms || terms.length === 0) return text;
  const cleaned = terms.filter((t) => t.length >= 2).sort((a, b) => b.length - a.length);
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

function anomalyTitle(type: AnomalyType, lang: Lang): string {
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
}

export const Stage3TimelinePanel: React.FC<Props> = ({ lang, reconciliation, trialDay1, clinicalNote }) => {
  const t = TRANSLATIONS[lang];
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>("ALL");
  const [selectedAnomalyId, setSelectedAnomalyId] = useState<string | null>(null);
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});

  const timelineOrders = useMemo(() => {
    if (timelineFilter === "ALL") return reconciliation.normalized_orders;
    if (timelineFilter === "ANOMALIES") {
      const anomDrugs = new Set(reconciliation.anomalies.map((a) => a.cmdecod));
      return reconciliation.normalized_orders.filter((o) => anomDrugs.has(o.cmdecod));
    }
    return reconciliation.normalized_orders.filter((o) => o.triage_category === timelineFilter);
  }, [reconciliation.normalized_orders, reconciliation.anomalies, timelineFilter]);

  const anomalyEvidenceMap = useMemo(() => {
    const map = new Map<string, Array<{ text: string; matchedTerms: string[] }>>();
    for (const anm of reconciliation.anomalies) {
      const matchingOrders = reconciliation.normalized_orders.filter((o) => anm.order_ids.includes(o.order_id));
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

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">Stage 3</div>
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
              {
                id: "ANOMALIES",
                zh: `僅顯示有矛盾 (${reconciliation.anomalies.length})`,
                en: `Discrepancies Only (${reconciliation.anomalies.length})`,
              },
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
                        {anomalyTitle(anm.type, lang)}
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
                    <strong className="text-slate-900">{lang === "zh" ? "建議：" : "Recommendation: "}</strong>
                    {lang === "zh" ? anm.recommended_action_zh : anm.recommended_action_en}
                  </p>

                  {traceOpen && (
                    <div className="mt-3 border-t border-slate-100 pt-2.5 space-y-2 text-[11px] text-slate-600">
                      <div className="font-semibold text-slate-800">
                        {lang === "zh"
                          ? "跨系統交叉佐證與規則判定依據（XAI）"
                          : "Multi-Source Cross-Reference & Rule Proof (XAI)"}
                      </div>
                      <ul className="space-y-1">
                        {anm.decision_trace.multi_source_citations.map((cit, ci) => (
                          <li key={ci} className="leading-relaxed">
                            <span className="mr-1.5 font-mono font-bold text-slate-900">[{cit.source}]</span>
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
                              <span className={`font-mono font-bold ${rc.passed ? "text-red-700" : "text-slate-400"}`}>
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
  );
};
