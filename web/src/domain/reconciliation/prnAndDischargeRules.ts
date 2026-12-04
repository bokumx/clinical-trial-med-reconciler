/**
 * Rule 1 (PRN / STAT Contextual Exception) and Rule 1.5 (Inpatient-to-Discharge Take-Home Transition).
 */

import { ReconciliationAnomaly } from "../types";
import { addDays, diffDays, formatIsoDate } from "../parsers";
import { OverlapContext } from "./overlapContext";
import { ActiveSegment, createSegmentFromOrder } from "./types";

export function applyPrnStatRule(
  ctx: OverlapContext,
  aid: string,
  hint: string | null,
  activeSegments: ActiveSegment[]
): ReconciliationAnomaly {
  const { prevOrder, curr, currStartDt, currEndDt, overlapDays } = ctx;
  const anomaly: ReconciliationAnomaly = {
    anomaly_id: aid,
    type: "PRN_STAT_CONTEXTUAL",
    severity: "info",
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
    summary_en: `Overlap (${overlapDays}d) involves STAT single-dose or PRN rescue order (${prevOrder.frequency_raw} vs. ${curr.frequency_raw}).`,
    summary_zh: `重疊區間（${overlapDays} 天）包含 STAT 單次急用或 PRN 備用醫囑（${prevOrder.frequency_raw} 與 ${curr.frequency_raw}），不納入慢箋重疊藥量順延。`,
    recommended_action_en: "Log STAT/PRN order separately from standing regimen in EDC.",
    recommended_action_zh: "將 STAT／PRN 給藥與常規處方分筆登錄 EDC。",
    decision_trace: {
      terminology_proof_zh: ctx.termProofZh,
      terminology_proof_en: ctx.termProofEn,
      calendar_math_proof_zh: ctx.baseMathZh,
      calendar_math_proof_en: ctx.baseMathEn,
      multi_source_citations: ctx.citations,
      rule_checks: [
        {
          label_zh: "規則 1：是否包含 STAT 單次或 PRN 頻次",
          label_en: "Rule 1: STAT or PRN frequency",
          passed: true,
          detail_zh: `命中（${prevOrder.frequency_raw} / ${curr.frequency_raw}）→ STAT/PRN 例外`,
          detail_en: `Triggered (${prevOrder.frequency_raw} / ${curr.frequency_raw}) → STAT/PRN Exception`,
        },
      ],
    },
  };

  activeSegments.push(
    createSegmentFromOrder(
      curr,
      currStartDt,
      currEndDt,
      hint,
      "Retained separately as STAT/PRN order.",
      "依 STAT/PRN 例外分筆登錄。",
      [aid]
    )
  );
  return anomaly;
}

export function applyDischargeTransitionRule(
  ctx: OverlapContext,
  aid: string,
  activeSegments: ActiveSegment[]
): ReconciliationAnomaly {
  const { overlappingSeg, prevOrder, curr, currStartDt, currEndDt, matchingDischarge, overlapDays } = ctx;
  if (matchingDischarge) {
    ctx.citations.push({
      source: "ADT",
      text_zh: `出院動態（${matchingDischarge.event_id}）：病人於 ${matchingDischarge.in_time} 自 ${matchingDischarge.care_unit} 辦理出院，住院醫囑終止並銜接出院帶藥。`,
      text_en: `ADT Discharge (${matchingDischarge.event_id}): discharged from ${matchingDischarge.care_unit} at ${matchingDischarge.in_time}; inpatient order ends upon discharge.`,
    });
  }

  const splitForTitration = ctx.isTitration;
  let truncEnd = splitForTitration ? addDays(currStartDt, -1) : currEndDt;
  if (splitForTitration && truncEnd.getTime() < overlappingSeg.start_dt.getTime()) {
    truncEnd = overlappingSeg.start_dt;
  }
  const hasAdtDischarge = Boolean(matchingDischarge);

  const anomaly: ReconciliationAnomaly = {
    anomaly_id: aid,
    type: "DISCHARGE_TRANSITION",
    severity: "medium",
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
    summary_en: `Inpatient-to-discharge transition (${overlapDays}d nominal overlap on ${curr.start_date}): ${hasAdtDischarge ? `ADT discharge record verified (${matchingDischarge!.in_time})` : "inferred from discharge department label (no ADT discharge record attached; manual check required)"}${splitForTitration ? ` with discharge dose adjustment (${prevOrder.dose_raw} ${prevOrder.frequency_raw} -> ${curr.dose_raw} ${curr.frequency_raw})` : ""}.`,
    summary_zh: `出院帶藥銜接重疊（${overlapDays} 天）：${hasAdtDischarge ? `已比對 ADT 出院時間（${matchingDischarge!.in_time}）` : "依開立單位為出院帶藥推判（無 ADT 出院紀錄佐證，請人工確認實際出院時間）"}${splitForTitration ? `，且出院帶藥調整為維持劑量（${prevOrder.dose_raw} ${prevOrder.frequency_raw} → ${curr.dose_raw} ${curr.frequency_raw}）` : "，住院剩餘天數不順延"}。`,
    recommended_action_en: splitForTitration
      ? `Stop inpatient dose on ${formatIsoDate(truncEnd)} and log adjusted discharge regimen through ${curr.end_date}.`
      : `Bridge inpatient course and discharge take-home Rx into a single continuous EDC record through ${curr.end_date}.`,
    recommended_action_zh: splitForTitration
      ? `住院端結束日截斷至 ${formatIsoDate(truncEnd)}，自出院日 ${curr.start_date} 起另開維持劑量 EDC 紀錄至 ${curr.end_date}。`
      : `以出院日銜接住院給藥與出院帶藥，合併為單一連續 EDC 紀錄至 ${curr.end_date}（不重複累計出院當日）。`,
    decision_trace: {
      terminology_proof_zh: ctx.termProofZh,
      terminology_proof_en: ctx.termProofEn,
      calendar_math_proof_zh: ctx.baseMathZh,
      calendar_math_proof_en: ctx.baseMathEn,
      multi_source_citations: ctx.citations,
      rule_checks: [
        {
          label_zh: "ADT 出院時間交叉比對",
          label_en: "ADT Discharge timestamp verification",
          passed: hasAdtDischarge,
          detail_zh: hasAdtDischarge
            ? `VERIFIED：ADT 出院紀錄（${matchingDischarge!.in_time}）與出院帶藥日吻合`
            : "NOT_AVAILABLE：未附帶 ADT 出院紀錄，僅依門診／出院單位名稱推判（須人工確認）",
          detail_en: hasAdtDischarge
            ? `VERIFIED: ADT discharge (${matchingDischarge!.in_time}) matches discharge Rx date`
            : "NOT_AVAILABLE: No ADT discharge record present; inferred from unit label (verify manually)",
        },
        {
          label_zh: "出院劑量／途徑是否變更",
          label_en: "Discharge regimen adjustment check",
          passed: splitForTitration,
          detail_zh: splitForTitration
            ? `劑量或途徑變更（${prevOrder.dose_raw} ${prevOrder.frequency_raw} → ${curr.dose_raw} ${curr.frequency_raw}）→ 分段登錄`
            : "劑量一致 → 合併為連續療程",
          detail_en: splitForTitration ? "Regimen adjusted -> Split EDC rows" : "Same regimen -> Continuous merge",
        },
      ],
    },
  };

  if (splitForTitration) {
    overlappingSeg.effective_end_dt = truncEnd;
    overlappingSeg.nominal_end_dt = truncEnd;
    overlappingSeg.leftover_days_accumulated = 0;
    overlappingSeg.anomaly_ids.push(aid);
    overlappingSeg.reconciliation_note_zh = `出院調整劑量，住院段截斷至 ${formatIsoDate(truncEnd)}。`;
    activeSegments.push({
      ...createSegmentFromOrder(
        curr,
        currStartDt,
        currEndDt,
        overlappingSeg.structured_indication_hint,
        `Discharge maintenance regimen through ${curr.end_date}.`,
        `出院帶藥維持劑量至 ${curr.end_date}。`,
        [aid]
      ),
      triage_category: overlappingSeg.triage_category,
      triage_sources: new Set([
        ...overlappingSeg.triage_sources,
        ...(hasAdtDischarge ? ["出院動態 (ADT)"] : []),
      ]),
      triage_sources_en: new Set([
        ...overlappingSeg.triage_sources_en,
        ...(hasAdtDischarge ? ["ADT Discharge"] : []),
      ]),
      is_prn: false,
      is_stat: false,
    });
  } else {
    if (currEndDt.getTime() > overlappingSeg.effective_end_dt.getTime()) {
      overlappingSeg.effective_end_dt = currEndDt;
    }
    if (currEndDt.getTime() > overlappingSeg.nominal_end_dt.getTime()) {
      overlappingSeg.nominal_end_dt = currEndDt;
    }
    const inpatientConsumed = Math.max(diffDays(currStartDt, overlappingSeg.start_dt), 0);
    overlappingSeg.total_days_supply = inpatientConsumed + curr.days_supply;
    overlappingSeg.source_orders.push(curr);
    if (!overlappingSeg.cmtrt_list.includes(curr.cmtrt)) {
      overlappingSeg.cmtrt_list.push(curr.cmtrt);
    }
    if (hasAdtDischarge) {
      overlappingSeg.triage_sources.add("出院動態 (ADT)");
      overlappingSeg.triage_sources_en.add("ADT Discharge");
    }
    overlappingSeg.anomaly_ids.push(aid);
    overlappingSeg.reconciliation_note = hasAdtDischarge
      ? `Bridged inpatient course + discharge Rx through ${curr.end_date} (ADT verified).`
      : `Bridged inpatient course + discharge Rx through ${curr.end_date} (no ADT record; verify manually).`;
    overlappingSeg.reconciliation_note_zh = hasAdtDischarge
      ? `已依 ADT 出院時間銜接住院與出院帶藥至 ${curr.end_date}。`
      : `已銜接住院與出院帶藥至 ${curr.end_date}（無 ADT 紀錄，請人工核對出院日）。`;
  }

  return anomaly;
}
