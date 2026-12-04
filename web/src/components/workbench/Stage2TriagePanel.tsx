/**
 * Stage 2: Automated EDC ConMed Screening & Triage Funnel.
 * Owns its own local selectedTriageBucket state.
 */

import React, { useMemo, useState } from "react";
import { EdcTriageCategory, ReconciliationResult } from "../../domain";
import { Lang } from "../../i18n/translations";

const TRIAGE_META: Record<EdcTriageCategory, { zh: string; en: string; accent: string }> = {
  EXCLUDE_NON_CONMED: { zh: "非 ConMed 排除", en: "Excluded (Non-CM)", accent: "text-slate-500" },
  MH: { zh: "MH 既往病史", en: "MH (Medical History)", accent: "text-slate-900" },
  AE: { zh: "AE 不良事件 (CS)", en: "AE (Clinically Sig.)", accent: "text-red-700" },
  PROPHYLAXIS: { zh: "PROPHYLAXIS 預防", en: "Prophylaxis / Pre-med", accent: "text-blue-700" },
  PENDING_PI_CS_NCS: { zh: "待 PI 判定 (AE/NCS)", en: "Pending PI (CS/NCS)", accent: "text-amber-700" },
};

const TRIAGE_BUCKETS: EdcTriageCategory[] = [
  "EXCLUDE_NON_CONMED",
  "MH",
  "AE",
  "PROPHYLAXIS",
  "PENDING_PI_CS_NCS",
];

interface Props {
  lang: Lang;
  reconciliation: ReconciliationResult;
}

export const Stage2TriagePanel: React.FC<Props> = ({ lang, reconciliation }) => {
  const [selectedBucket, setSelectedBucket] = useState<EdcTriageCategory | "ALL">("ALL");

  const visibleOrders = useMemo(() => {
    if (selectedBucket === "ALL") return reconciliation.all_triaged_orders;
    return reconciliation.all_triaged_orders.filter((o) => o.triage_category === selectedBucket);
  }, [reconciliation.all_triaged_orders, selectedBucket]);

  return (
    <div className="border border-slate-200 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">Stage 2</div>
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

      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <button
          type="button"
          onClick={() => setSelectedBucket("ALL")}
          className={`border p-2.5 text-left transition ${
            selectedBucket === "ALL" ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white hover:border-slate-400"
          }`}
        >
          <div className="text-[11px] text-slate-500">{lang === "zh" ? "全部原始醫囑" : "All Raw Orders"}</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-slate-900">{reconciliation.summary.total_raw_orders}</div>
        </button>

        {TRIAGE_BUCKETS.map((cat) => {
          const active = selectedBucket === cat;
          return (
            <button
              type="button"
              key={cat}
              onClick={() => setSelectedBucket(cat)}
              className={`border p-2.5 text-left transition ${
                active ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white hover:border-slate-400"
              }`}
            >
              <div className={`text-[11px] font-semibold ${TRIAGE_META[cat].accent}`}>
                {lang === "zh" ? TRIAGE_META[cat].zh : TRIAGE_META[cat].en}
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold text-slate-900">{reconciliation.triage_counts[cat]}</div>
            </button>
          );
        })}
      </div>

      <p className="mt-2 text-[11px] text-slate-500">
        {lang === "zh"
          ? "ICH-GCP 分流原則：並非單靠給藥日期判定 AE——試驗日後新增用藥須具備「新診斷（ICD-10）或異常檢驗值」等客觀佐證才歸類為 AE (CS)；缺乏客觀異常佐證之試驗日後醫囑或 PRN 用藥，將標記為「待 PI 判定 (AE/NCS)」供主持人評估是否具臨床意義（CS vs. NCS）。"
          : "ICH-GCP Triage Principle: Post-Trial Day 1 start dates alone do not establish an AE. Objective corroboration (new ICD-10 diagnosis or abnormal lab) is required for AE (CS); uncorroborated post-Day 1 or PRN orders are held as Pending PI (CS/NCS) for Investigator evaluation."}
      </p>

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
            {visibleOrders.map((o) => (
              <tr key={o.order_id} className={o.is_non_conmed ? "text-slate-400 line-through decoration-slate-300" : ""}>
                <td className="px-2 py-1.5 font-mono whitespace-nowrap">{o.order_id}</td>
                <td className={`px-2 py-1.5 font-semibold whitespace-nowrap no-underline ${TRIAGE_META[o.triage_category].accent}`}>
                  {lang === "zh" ? TRIAGE_META[o.triage_category].zh : TRIAGE_META[o.triage_category].en}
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
                <td className="px-2 py-1.5 text-slate-600">{lang === "zh" ? o.triage_reason_zh : o.triage_reason_en}</td>
                <td className="px-2 py-1.5 text-[11px] text-slate-600">
                  {(lang === "zh" ? o.triage_sources : o.triage_sources_en).join(" · ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
