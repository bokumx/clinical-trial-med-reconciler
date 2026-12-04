/**
 * Single Memoized EDC ConMed Review Row.
 * Owns its own row-local editing state (isEditing, editDraft, editError) so keystrokes
 * NEVER trigger re-renders in sibling rows, Stage 1-3, or the workbench container.
 */

import React, { useState } from "react";
import { EdcLinkageType, EnrichedEdcRow, RowEditDraft } from "../../hooks";
import { Lang, TRANSLATIONS } from "../../i18n/translations";

interface Props {
  lang: Lang;
  row: EnrichedEdcRow;
  xaiOpen: boolean;
  onApprove: (row: EnrichedEdcRow) => void;
  onToggleOngoing: (row: EnrichedEdcRow) => void;
  onCommitEdit: (row: EnrichedEdcRow, draft: RowEditDraft) => { ok: boolean; error?: string };
  onToggleXai: (rowKey: string) => void;
}

function formatLinkageLabel(linkage: EdcLinkageType, lang: Lang): string {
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
}

export const EdcReviewRow: React.FC<Props> = React.memo(
  ({ lang, row, xaiOpen, onApprove, onToggleOngoing, onCommitEdit, onToggleXai }) => {
    const t = TRANSLATIONS[lang];
    const [editDraft, setEditDraft] = useState<RowEditDraft | null>(null);
    const [editError, setEditError] = useState<string | null>(null);
    const isEditing = editDraft !== null;

    const startEdit = () => {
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
      setEditDraft(null);
      setEditError(null);
    };

    const saveEdit = () => {
      if (!editDraft) return;
      const result = onCommitEdit(row, editDraft);
      if (!result.ok) {
        setEditError(result.error || (lang === "zh" ? "輸入格式無效" : "Invalid input"));
        return;
      }
      setEditError(null);
      setEditDraft(null);
    };

    return (
      <>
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
                {editError && <div className="font-sans text-[10px] font-medium text-red-700">{editError}</div>}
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
                onChange={(e) => setEditDraft({ ...editDraft, linkage: e.target.value as EdcLinkageType })}
                className="rounded border border-slate-300 px-1 py-1 text-xs"
              >
                <option value="PENDING_PI">
                  {lang === "zh" ? "待 PI 醫療裁定（AE / 非 AE）" : "Pending PI Medical Review"}
                </option>
                <option value="AE">
                  {lang === "zh" ? "疑似 AE（待 PI 簽核）" : "Suspected AE (PI Confirm)"}
                </option>
                <option value="MH">{lang === "zh" ? "MH（既往病史）" : "MH (Medical History)"}</option>
                <option value="PROPHYLAXIS">
                  {lang === "zh" ? "PROPHYLAXIS（預防用藥）" : "PROPHYLAXIS"}
                </option>
                <option value="NCS">{lang === "zh" ? "PI 判定非 AE" : "PI Confirmed Non-AE"}</option>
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
                  {formatLinkageLabel(row.finalLinkage, lang)}
                </span>
                {row.ctcae_grade !== null && (row.finalLinkage === "AE" || row.finalLinkage === "PENDING_PI") && (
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
                    onClick={saveEdit}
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
                    onClick={() => onApprove(row)}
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
                    {row.approved ? (lang === "zh" ? "取消確認" : "Unapprove") : t.btnApprove}
                  </button>
                  <button
                    type="button"
                    onClick={startEdit}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:border-slate-400"
                  >
                    {t.btnEdit}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleOngoing(row)}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:border-slate-400"
                  >
                    {row.finalOngoing === "Y" ? "End" : "Ongoing"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleXai(row.row_key)}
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
                          &quot;{f.feature}&quot; (+{f.contribution.toFixed(2)})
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
      </>
    );
  }
);

EdcReviewRow.displayName = "EdcReviewRow";
