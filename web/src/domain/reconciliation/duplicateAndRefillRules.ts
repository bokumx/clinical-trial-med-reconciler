/**
 * Rule 4 (Inpatient / Same-Day Duplicate — no inpatient carry-over) and
 * Rule 5 (Outpatient Early Refill Carry-over with exact union-span MPR & net stockpiling math).
 */

import { ReconciliationAnomaly } from "../types";
import { addDays, diffDays, formatIsoDate } from "../parsers";
import { OverlapContext } from "./overlapContext";
import { ActiveSegment, createSegmentFromOrder } from "./types";

export function applyDuplicateOrderRule(
  ctx: OverlapContext,
  aid: string,
  isInpatientOverlap: boolean
): ReconciliationAnomaly {
  const { overlappingSeg, prevOrder, curr, currEndDt, overlapDays } = ctx;

  const anomaly: ReconciliationAnomaly = {
    anomaly_id: aid,
    type: "DUPLICATE_ORDER",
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
    summary_en: isInpatientOverlap
      ? `Inpatient renewed/overlapping order in ${ctx.unit2} (${overlapDays}d overlap). Outpatient stockpiling carry-over is disabled for inpatient UDD orders.`
      : `Same-day duplicate or returned order in ${ctx.unit2} (${overlapDays}d overlap).`,
    summary_zh: isInpatientOverlap
      ? `住院續開或同單位重疊醫囑（${ctx.unit2}，重疊 ${overlapDays} 天；住院單一劑量給藥不套用門診餘藥順延）。`
      : `同日同單位重複開藥或前筆已退藥（${ctx.unit2}，重疊 ${overlapDays} 天）。`,
    recommended_action_en: "Deduplicate into a single continuous EDC row and verify eMAR / pharmacy log.",
    recommended_action_zh: "核對 eMAR／藥局發藥紀錄後去重合併為單筆連續 EDC 紀錄。",
    decision_trace: {
      terminology_proof_zh: ctx.termProofZh,
      terminology_proof_en: ctx.termProofEn,
      calendar_math_proof_zh: ctx.baseMathZh,
      calendar_math_proof_en: ctx.baseMathEn,
      multi_source_citations: ctx.citations,
      rule_checks: [
        {
          label_zh: "規則 4：住院續開／同日同單位重疊（禁止住院套用門診順延）",
          label_en: "Rule 4: Inpatient renewal or same-day duplicate (no inpatient carry-over)",
          passed: true,
          detail_zh: `命中（${curr.start_date}，${ctx.unit2}）→ 去重合併`,
          detail_en: `Triggered (${curr.start_date}, ${ctx.unit2}) -> Deduplicated merge`,
        },
      ],
    },
  };

  if (currEndDt.getTime() > overlappingSeg.effective_end_dt.getTime()) {
    overlappingSeg.effective_end_dt = currEndDt;
  }
  if (currEndDt.getTime() > overlappingSeg.nominal_end_dt.getTime()) {
    overlappingSeg.nominal_end_dt = currEndDt;
  }
  overlappingSeg.source_orders.push(curr);
  if (!overlappingSeg.cmtrt_list.includes(curr.cmtrt)) {
    overlappingSeg.cmtrt_list.push(curr.cmtrt);
  }
  overlappingSeg.anomaly_ids.push(aid);

  return anomaly;
}

export function applyEarlyRefillRule(
  ctx: OverlapContext,
  aid: string,
  carryoverMode: "carryover" | "split",
  hint: string | null,
  activeSegments: ActiveSegment[]
): ReconciliationAnomaly {
  const { overlappingSeg, prevOrder, curr, currStartDt, currEndDt, overlapDays } = ctx;
  const leftoverDays = overlapDays;
  const carryoverEndDt = addDays(overlappingSeg.effective_end_dt, curr.days_supply);
  const carryoverEndStr = formatIsoDate(carryoverEndDt);
  const newTotalSupply = overlappingSeg.total_days_supply + curr.days_supply;
  const unionNominalEnd =
    currEndDt.getTime() > overlappingSeg.nominal_end_dt.getTime()
      ? currEndDt
      : overlappingSeg.nominal_end_dt;
  const nominalSpan = Math.max(diffDays(unionNominalEnd, overlappingSeg.start_dt) + 1, 1);
  const netStockpiledDays = Math.max(newTotalSupply - nominalSpan, 0);
  const mpr = Number((newTotalSupply / nominalSpan).toFixed(2));

  const anomaly: ReconciliationAnomaly = {
    anomaly_id: aid,
    type: "EARLY_REFILL_LEFTOVER",
    severity: leftoverDays >= 3 ? "high" : "medium",
    cmdecod: curr.cmdecod,
    atc_code: curr.atc_code,
    order_ids: [prevOrder.order_id, curr.order_id],
    cmtrt_pair: [prevOrder.cmtrt, curr.cmtrt],
    unit_pair: [ctx.unit1, ctx.unit2],
    order_spans: ctx.orderSpans,
    cross_brand_caught: ctx.crossBrand,
    overlap_days: overlapDays,
    leftover_days: leftoverDays,
    mpr,
    carryover_end_date: carryoverEndStr,
    overlap_start_date: ctx.overlapStartStr,
    overlap_end_date: ctx.overlapEndStr,
    summary_en: `Outpatient early refill detected (${leftoverDays}d overlapping days' supply; MPR=${mpr.toFixed(2)}${ctx.crossBrand ? "; different brand names mapped via WHO ATC" : ""}). Estimated carry-over extends supply to ${carryoverEndStr} (confirm actual pill count).`,
    summary_zh: `門診提早回診重疊領藥：前次處方尚餘 ${leftoverDays} 天即再次領藥（MPR=${mpr.toFixed(2)}${ctx.crossBrand ? "；外院與本院不同品名經 WHO ATC 確認為同成分" : ""}）。若計入餘藥順延，預估結束日為 ${carryoverEndStr}（須與受試者核對實際餘藥）。`,
    recommended_action_en: `Merge into a continuous EDC record through ${carryoverEndStr} only after confirming actual pill count / early refill reason in clinic note.`,
    recommended_action_zh: `合併為單一連續 EDC 紀錄並參考順延結束日 ${carryoverEndStr}，同時須核對門診病歷與受試者實際餘藥清點。`,
    decision_trace: {
      terminology_proof_zh: ctx.termProofZh,
      terminology_proof_en: ctx.termProofEn,
      calendar_math_proof_zh: `${ctx.baseMathZh}；順延後預估結束日 = ${ctx.segEndStr} + ${curr.days_supply} 天 = ${carryoverEndStr}；MPR = ${newTotalSupply} / ${nominalSpan} = ${mpr.toFixed(2)}`,
      calendar_math_proof_en: `${ctx.baseMathEn}; estimated carry-over end = ${ctx.segEndStr} + ${curr.days_supply}d = ${carryoverEndStr}; MPR = ${newTotalSupply} / ${nominalSpan} = ${mpr.toFixed(2)}`,
      multi_source_citations: ctx.citations,
      rule_checks: [
        {
          label_zh: "規則 1–4：排除 STAT/PRN、轉床、調藥與住院重疊",
          label_en: "Rules 1–4: Excluded STAT/PRN, transfer, titration, inpatient",
          passed: false,
          detail_zh: `門診同劑量（${curr.dose_raw} ${curr.frequency_raw}）`,
          detail_en: `Same outpatient dose (${curr.dose_raw} ${curr.frequency_raw})`,
        },
        {
          label_zh: "規則 5：門診前次處方未用畢提前續領（重疊日數 ≥ 1 天）",
          label_en: "Rule 5: Outpatient early refill prior to supply run-out (overlap >= 1d)",
          passed: true,
          detail_zh: `命中（提前 ${leftoverDays} 天，MPR = ${mpr.toFixed(2)}）→ 重疊藥量順延參考`,
          detail_en: `Triggered (${leftoverDays}d early, MPR = ${mpr.toFixed(2)}) -> Days' Supply Carry-over`,
        },
      ],
    },
  };

  if (carryoverMode === "carryover") {
    overlappingSeg.effective_end_dt = carryoverEndDt;
    overlappingSeg.nominal_end_dt = unionNominalEnd;
    overlappingSeg.total_days_supply = newTotalSupply;
    overlappingSeg.leftover_days_accumulated = netStockpiledDays;
    overlappingSeg.source_orders.push(curr);
    if (!overlappingSeg.cmtrt_list.includes(curr.cmtrt)) {
      overlappingSeg.cmtrt_list.push(curr.cmtrt);
    }
    overlappingSeg.reconciliation_note = `Merged outpatient early refill with +${netStockpiledDays}d net carry-over (estimated end ${carryoverEndStr}).`;
    overlappingSeg.reconciliation_note_zh = `已合併門診提早領藥並計算淨順延 +${netStockpiledDays} 天（預估結束日 ${carryoverEndStr}）。`;
    overlappingSeg.anomaly_ids.push(aid);
  } else {
    const splitSeg = createSegmentFromOrder(
      curr,
      currStartDt,
      currEndDt,
      hint,
      `Split by dispense date (${leftoverDays}d refill overlap flagged).`,
      `依領藥日拆分（標記重疊 ${leftoverDays} 天，未順延）。`,
      [aid]
    );
    splitSeg.is_prn = false;
    splitSeg.is_stat = false;
    activeSegments.push(splitSeg);
  }

  return anomaly;
}
