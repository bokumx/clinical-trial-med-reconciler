/**
 * Rule 2: Bed-Transfer Duplicate with dynamic ADT & eMAR administration verification.
 * Enforces the emarContradicted safety guard (never silently deduplicates true bedside double-dosing!).
 */

import { ReconciliationAnomaly } from "../types";
import { OverlapContext } from "./overlapContext";
import { ActiveSegment, createSegmentFromOrder } from "./types";

function parseAdminMs(ts?: string): number {
  if (!ts) return NaN;
  const norm = ts.trim().replace(" ", "T");
  return Date.parse(norm.length === 16 ? `${norm}:00Z` : norm.length === 10 ? `${norm}T00:00:00Z` : norm);
}

export function applyBedTransferRule(
  ctx: OverlapContext,
  aid: string,
  hint: string | null,
  activeSegments: ActiveSegment[]
): ReconciliationAnomaly {
  const { overlappingSeg, prevOrder, curr, currStartDt, currEndDt, prevEmar, currEmar, matchingTransfer, overlapDays } =
    ctx;
  const hasAdt = Boolean(matchingTransfer);
  const hasEmar = Boolean(prevEmar || currEmar);
  const prevLastMs = parseAdminMs(prevEmar?.last_admin);
  const currFirstMs = parseAdminMs(currEmar?.first_admin);

  const emarContradicted =
    Boolean(prevEmar && currEmar) &&
    !Number.isNaN(prevLastMs) &&
    !Number.isNaN(currFirstMs) &&
    prevLastMs >= currFirstMs &&
    prevEmar!.doses_given > 0 &&
    currEmar!.doses_given > 0;

  const emarConfirmedStop =
    !emarContradicted &&
    Boolean(
      (prevEmar && /STOPPED|HOLD|CANCELLED|NOT_GIVEN/i.test(prevEmar.status)) ||
        (!Number.isNaN(prevLastMs) && !Number.isNaN(currFirstMs) && prevLastMs < currFirstMs)
    );

  if (matchingTransfer) {
    ctx.citations.push({
      source: "ADT",
      text_zh: `轉床動態（${matchingTransfer.event_id}）：病人於 ${matchingTransfer.in_time} 轉入 ${matchingTransfer.care_unit}，與 ${curr.order_id} 開立日期吻合。`,
      text_en: `ADT Transfer (${matchingTransfer.event_id}): transferred to ${matchingTransfer.care_unit} at ${matchingTransfer.in_time}, matching ${curr.order_id} start date.`,
    });
  }

  const proofSuffixZh = emarContradicted
    ? "；⚠ 警告（CONTRADICTED）：eMAR 顯示前筆最後給藥晚於新筆首次給藥，疑似床邊真實重複給藥，請立即通報 PI 評估用藥安全／AE！"
    : hasAdt && emarConfirmedStop
    ? "；已交叉比對 ADT 轉床動態與 eMAR 確認未重複給藥（VERIFIED）。"
    : hasAdt
    ? "；已比對 ADT 轉床動態（缺完整 eMAR 停給佐證，請人工核對實際停給時間）。"
    : emarConfirmedStop
    ? "；已比對 eMAR 確認未重複給藥（缺 ADT 轉床動態）。"
    : "；僅依 CPOE 開立單位與時間重疊偵測（未附帶完整 ADT／eMAR 佐證資料，請人工核對）。";
  const proofSuffixEn = emarContradicted
    ? " — ALERT (CONTRADICTED): eMAR shows prior order administered AFTER receiving ward first dose (suspected real bedside double-dosing; escalate to PI!)."
    : hasAdt && emarConfirmedStop
    ? " (VERIFIED via ADT transfer + eMAR non-overlapping administration)."
    : hasAdt
    ? " (ADT transfer verified; eMAR stop proof unavailable — confirm manually)."
    : emarConfirmedStop
    ? " (eMAR non-overlap verified; ADT transfer unavailable)."
    : " (CPOE overlap only — ADT/eMAR not available; manual verification required).";

  const anomaly: ReconciliationAnomaly = {
    anomaly_id: aid,
    type: "ER_TO_WARD_DUPLICATE",
    severity: "high",
    cmdecod: curr.cmdecod,
    atc_code: curr.atc_code,
    order_ids: [prevOrder.order_id, curr.order_id],
    cmtrt_pair: [prevOrder.cmtrt, curr.cmtrt],
    unit_pair: [ctx.unit1, ctx.unit2],
    order_spans: ctx.orderSpans,
    cross_brand_caught: ctx.crossBrand,
    overlap_days: overlapDays,
    leftover_days: 0,
    mpr: null,
    carryover_end_date: null,
    overlap_start_date: ctx.overlapStartStr,
    overlap_end_date: ctx.overlapEndStr,
    summary_en: `Bed-transfer duplicate (${overlapDays}d overlap) between ${ctx.unit1} and ${ctx.unit2} for ${curr.cmdecod} (${curr.atc_code})${proofSuffixEn}`,
    summary_zh: `轉床重複開藥（重疊 ${overlapDays} 天）：${ctx.unit1} 開立之「${prevOrder.cmtrt}」與轉入 ${ctx.unit2} 後開立之「${curr.cmtrt}」時間重疊${proofSuffixZh}`,
    recommended_action_en: emarContradicted
      ? "DO NOT silently deduplicate! eMAR indicates possible real bedside double-dosing — escalate immediately to PI for medication error / AE assessment."
      : "Confirm receiving ward eMAR as authoritative, truncate prior unit's overlapping days, and merge into one continuous EDC ConMed row.",
    recommended_action_zh: emarContradicted
      ? "切勿逕行去重合併！eMAR 顯示疑似床邊實際重複給藥，請立即通報 PI 評估用藥安全事件與 AE。"
      : "以轉入單位之實際護理給藥紀錄（eMAR）為準，截斷前單位重疊天數並合併為單一連續 EDC 紀錄。",
    decision_trace: {
      terminology_proof_zh: ctx.termProofZh,
      terminology_proof_en: ctx.termProofEn,
      calendar_math_proof_zh: ctx.baseMathZh,
      calendar_math_proof_en: ctx.baseMathEn,
      multi_source_citations: ctx.citations,
      rule_checks: [
        {
          label_zh: "規則 1：是否含 STAT / PRN",
          label_en: "Rule 1: STAT / PRN frequency",
          passed: false,
          detail_zh: `皆為常規頻次（${prevOrder.frequency_raw} / ${curr.frequency_raw}）`,
          detail_en: `Both scheduled (${prevOrder.frequency_raw} / ${curr.frequency_raw})`,
        },
        {
          label_zh: "規則 2：跨單位轉床重疊",
          label_en: "Rule 2: Bed-transfer overlap",
          passed: true,
          detail_zh: `命中（${ctx.unit1} → ${ctx.unit2}，間隔 ${ctx.dayGap} 天）→ 轉床重複開藥`,
          detail_en: `Triggered (${ctx.unit1} -> ${ctx.unit2}, gap ${ctx.dayGap}d) -> Bed-Transfer Duplicate`,
        },
        {
          label_zh: "ADT／eMAR 跨表佐證狀態",
          label_en: "ADT / eMAR corroboration status",
          passed: !emarContradicted && (hasAdt || emarConfirmedStop),
          detail_zh: emarContradicted
            ? `CONTRADICTED（eMAR 顯示前筆 ${prevEmar!.last_admin} 晚於新筆 ${currEmar!.first_admin}，疑似真實重複給藥！）`
            : hasAdt && emarConfirmedStop
            ? `VERIFIED（ADT ${matchingTransfer!.event_id} ＋ eMAR 確認未重複給藥）`
            : hasAdt
            ? `PARTIAL（僅有 ADT ${matchingTransfer!.event_id}，缺 eMAR 停給佐證）`
            : hasEmar
            ? "PARTIAL（具 eMAR 紀錄，缺 ADT 轉床動態）"
            : "NOT_AVAILABLE（無 ADT／eMAR 佐證資料，須人工查核）",
          detail_en: emarContradicted
            ? `CONTRADICTED (eMAR prior last_admin ${prevEmar!.last_admin} > curr first_admin ${currEmar!.first_admin} — suspected real double-dosing!)`
            : hasAdt && emarConfirmedStop
            ? `VERIFIED (ADT ${matchingTransfer!.event_id} + eMAR stop confirmed)`
            : hasAdt
            ? `PARTIAL (ADT ${matchingTransfer!.event_id} only; no eMAR stop proof)`
            : hasEmar
            ? "PARTIAL (eMAR only; no ADT)"
            : "NOT_AVAILABLE (no ADT/eMAR attached; verify manually)",
        },
      ],
    },
  };

  if (emarContradicted) {
    overlappingSeg.triage_sources.add("⚠ eMAR 疑似重複給藥（待 PI 核實）");
    overlappingSeg.triage_sources_en.add("⚠ eMAR Contradicted Double-Dosing (PI Review)");
    overlappingSeg.reconciliation_note = `ALERT (CONTRADICTED): eMAR shows overlapping bedside administration (${prevEmar!.last_admin} >= ${currEmar!.first_admin}) — kept separate for PI/CRN safety review (NOT auto-merged).`;
    overlappingSeg.reconciliation_note_zh = `⚠ 警告（未自動去重）：eMAR 顯示前筆末次給藥（${prevEmar!.last_admin}）晚於或等同新筆首次給藥（${currEmar!.first_admin}），保留獨立列供 PI／CRN 核實！`;
    overlappingSeg.anomaly_ids.push(aid);

    const separateSeg = createSegmentFromOrder(
      curr,
      currStartDt,
      currEndDt,
      hint || overlappingSeg.structured_indication_hint,
      `ALERT (CONTRADICTED): Kept separate due to eMAR double-dosing conflict (${prevOrder.order_id} vs ${curr.order_id}).`,
      `⚠ eMAR 證實床邊重複給藥衝突（${prevOrder.order_id} vs ${curr.order_id}），保留獨立列供 PI 評估安全事件。`,
      [aid]
    );
    separateSeg.triage_category = curr.triage_category === "AE" ? "AE" : "PENDING_PI_CS_NCS";
    separateSeg.triage_sources.add("⚠ eMAR 疑似重複給藥（未自動合併）");
    separateSeg.triage_sources_en.add("⚠ eMAR Contradicted Double-Dosing (Not Merged)");
    separateSeg.is_prn = false;
    separateSeg.is_stat = false;
    activeSegments.push(separateSeg);
    return anomaly;
  }

  if (currEndDt.getTime() > overlappingSeg.effective_end_dt.getTime()) {
    overlappingSeg.effective_end_dt = currEndDt;
  }
  if (currEndDt.getTime() > overlappingSeg.nominal_end_dt.getTime()) {
    overlappingSeg.nominal_end_dt = currEndDt;
  }
  overlappingSeg.source_orders.push(curr);
  if (hasAdt) {
    overlappingSeg.triage_sources.add("轉床動態 (ADT)");
    overlappingSeg.triage_sources_en.add("ADT Transfer");
  }
  if (emarConfirmedStop) {
    overlappingSeg.triage_sources.add("護理給藥 (eMAR)");
    overlappingSeg.triage_sources_en.add("eMAR");
  }
  if (!overlappingSeg.cmtrt_list.includes(curr.cmtrt)) {
    overlappingSeg.cmtrt_list.push(curr.cmtrt);
  }
  overlappingSeg.reconciliation_note =
    hasAdt || emarConfirmedStop
      ? `Merged bed-transfer duplicate (${overlapDays}d removed; ${hasAdt ? "ADT" : ""}${hasAdt && emarConfirmedStop ? "/" : ""}${emarConfirmedStop ? "eMAR" : ""} verified).`
      : `Merged bed-transfer duplicate (${overlapDays}d removed; CPOE only — verify eMAR manually).`;
  overlappingSeg.reconciliation_note_zh =
    hasAdt || emarConfirmedStop
      ? `已核對轉床重複開藥（移除 ${overlapDays} 天重疊；具 ${hasAdt ? "ADT" : ""}${hasAdt && emarConfirmedStop ? "／" : ""}${emarConfirmedStop ? "eMAR" : ""} 佐證）。`
      : `已核對轉床重複開藥（移除 ${overlapDays} 天重疊；僅 CPOE 紀錄，請人工核對 eMAR）。`;
  overlappingSeg.anomaly_ids.push(aid);

  return anomaly;
}
