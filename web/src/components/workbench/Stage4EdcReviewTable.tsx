/**
 * Stage 4: Standardized Multi-Drug EDC ConMed Review Table (HITL + Export + Review Log Prototype).
 * Delegates row-level editing state to memoized EdcReviewRow instances.
 */

import React, { useCallback, useState } from "react";
import { SaeHospitalizationEvent } from "../../domain";
import { AuditLogEntry, EnrichedEdcRow, RowEditDraft } from "../../hooks";
import { Lang, TRANSLATIONS } from "../../i18n/translations";
import { EdcReviewRow } from "./EdcReviewRow";

interface Props {
  lang: Lang;
  saeEvents: SaeHospitalizationEvent[];
  enrichedEdcRows: EnrichedEdcRow[];
  auditLogs: AuditLogEntry[];
  onApprove: (row: EnrichedEdcRow) => void;
  onToggleOngoing: (row: EnrichedEdcRow) => void;
  onCommitEdit: (row: EnrichedEdcRow, draft: RowEditDraft) => { ok: boolean; error?: string };
  onExportEdcCsv: () => void;
  onExportDrugMapCsv: () => void;
  onExportFhirJson: () => void;
  onExportAuditJson: () => void;
}

export const Stage4EdcReviewTable: React.FC<Props> = ({
  lang,
  saeEvents,
  enrichedEdcRows,
  auditLogs,
  onApprove,
  onToggleOngoing,
  onCommitEdit,
  onExportEdcCsv,
  onExportDrugMapCsv,
  onExportFhirJson,
  onExportAuditJson,
}) => {
  const t = TRANSLATIONS[lang];
  const [expandedXaiRowId, setExpandedXaiRowId] = useState<string | null>(null);

  const handleToggleXai = useCallback((rowKey: string) => {
    setExpandedXaiRowId((prev) => (prev === rowKey ? null : rowKey));
  }, []);

  return (
    <>
      <div className="border-t border-slate-200 pt-6">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">Stage 4</div>
        <h3 className="text-sm font-bold text-slate-900">{t.edcTableTitle}</h3>
        <p className="mt-1 text-xs text-slate-600">{t.edcTableDesc}</p>

        {saeEvents.length > 0 && (
          <div className="mt-3 border-l-4 border-red-600 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-900">
            <div className="font-bold">
              {lang === "zh"
                ? `SAE 嚴重性警示（ICH E2A）：偵測到 ${saeEvents.length} 起試驗期間住院事件（與 CTCAE 嚴重度獨立）`
                : `ICH E2A SAE Seriousness Alert: ${saeEvents.length} post-Day 1 inpatient admission(s) detected`}
            </div>
            <ul className="mt-1 list-disc pl-4 space-y-0.5 text-[11px] text-red-800">
              {saeEvents.map((ev, i) => (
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
              {enrichedEdcRows.map((row) => (
                <EdcReviewRow
                  key={row.row_key}
                  lang={lang}
                  row={row}
                  xaiOpen={expandedXaiRowId === row.row_key}
                  onApprove={onApprove}
                  onToggleOngoing={onToggleOngoing}
                  onCommitEdit={onCommitEdit}
                  onToggleXai={handleToggleXai}
                />
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold text-slate-700">{t.exportTitle}:</span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onExportEdcCsv}
              className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              {t.exportEdcCsv}
            </button>
            <button
              type="button"
              onClick={onExportDrugMapCsv}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400"
            >
              {t.exportMappingCsv}
            </button>
            <button
              type="button"
              onClick={onExportFhirJson}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400"
            >
              {t.exportFhirJson}
            </button>
            <button
              type="button"
              onClick={onExportAuditJson}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400"
            >
              {t.exportAuditJson}
            </button>
          </div>
        </div>
      </div>

      {/* Session Review Log Prototype & Clinical Governance Notice (Zero-PHI) */}
      <div className="grid gap-6 border-t border-slate-200 pt-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">{t.auditTrailTitle}</h3>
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
              ? "零外流與 GCP 職責分離聲明（Client-Side Prototype）"
              : "Zero-PHI Offline Guarantee & ICH-GCP Scope"}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
            {lang === "zh"
              ? "本原型全程於瀏覽器離線運算，已移除外部公有雲 API Key 輸入介面以杜絕病歷外流風險。本工具定位為研究護理師（CRN）前置核對草稿輔助：所有 AE／非 AE 歸屬、CTCAE 分級與 SAE 通報均屬 AI 輔助訊號，最終醫療判定與電子簽核權限依法歸屬試驗主持人（PI／Sub-I）；正式院內上線須整合後端不可竄改稽核儲存與 SSO 身分驗證（本端僅為 Client-Side Tamper-Evident Prototype）。"
              : "All reconciliation and NLP inference run 100% offline in the browser (external cloud API key inputs removed to prevent PHI leakage). This Client-Side Tamper-Evident Prototype assists CRN draft preparation only: AE attribution, CTCAE grading, and SAE reporting are advisory signals requiring PI/Sub-I medical sign-off and validated server-side audit storage prior to clinical production."}
          </p>
        </div>
      </div>
    </>
  );
};
