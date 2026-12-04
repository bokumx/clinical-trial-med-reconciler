/**
 * Rule 3: Dose, Frequency, or Route Titration Auto-Split (incl. PO != NG and <=3d inpatient bridge tail preservation).
 */

import { ReconciliationAnomaly } from "../types";
import { INPATIENT_SETTINGS } from "../terminology";
import { addDays, diffDays, formatIsoDate } from "../parsers";
import { OverlapContext } from "./overlapContext";
import { ActiveSegment, createSegmentFromOrder } from "./types";

export function applyTitrationRule(
  ctx: OverlapContext,
  aid: string,
  hint: string | null,
  activeSegments: ActiveSegment[]
): ReconciliationAnomaly {
  const { overlappingSeg, prevOrder, curr, currStartDt, currEndDt, matchingLab, overlapDays } = ctx;

  if (matchingLab) {
    ctx.citations.push({
      source: "Labs/Vitals",
      text_zh: `${matchingLab.date} 客觀量測異常：${matchingLab.item} = ${matchingLab.value}（${matchingLab.flag}），佐證臨床調整處方之原因。`,
      text_en: `Objective measurement on ${matchingLab.date}: ${matchingLab.item} = ${matchingLab.value} (${matchingLab.flag}), corroborating regimen adjustment.`,
    });
  }

  let truncatedEnd = addDays(currStartDt, -1);
  if (truncatedEnd.getTime() < overlappingSeg.start_dt.getTime()) {
    truncatedEnd = overlappingSeg.start_dt;
  }
  const truncStr = formatIsoDate(truncatedEnd);

  const anomaly: ReconciliationAnomaly = {
    anomaly_id: aid,
    type: "DOSE_TITRATION",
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
    summary_en: `Dose/frequency/route change (${overlapDays}d nominal overlap): ${prevOrder.dose_raw} ${prevOrder.frequency_raw} (${prevOrder.route}) -> ${curr.dose_raw} ${curr.frequency_raw} (${curr.route}) on ${curr.start_date}${matchingLab ? ` (corroborated by ${matchingLab.item} ${matchingLab.value})` : ""}.`,
    summary_zh: `劑量、頻次或途徑調整（原處方尚餘 ${overlapDays} 天）：由 ${prevOrder.dose_raw} ${prevOrder.frequency_raw}（${prevOrder.route}）變更為 ${curr.dose_raw} ${curr.frequency_raw}（${curr.route}，自 ${curr.start_date} 起）${matchingLab ? `，與檢驗／生命徵象異常（${matchingLab.item} ${matchingLab.value}）吻合` : ""}。`,
    recommended_action_en: `Split into two EDC rows: truncate prior stop date (CMENDTC) to ${truncStr} and initiate new regimen row on ${curr.start_date}.`,
    recommended_action_zh: `於 EDC 分段登錄：將舊處方結束日（CMENDTC）截斷至 ${truncStr}，並自 ${curr.start_date} 起新增調整後紀錄。`,
    decision_trace: {
      terminology_proof_zh: ctx.termProofZh,
      terminology_proof_en: ctx.termProofEn,
      calendar_math_proof_zh: `${ctx.baseMathZh}；截斷算式：${curr.start_date} − 1 天 = ${truncStr}`,
      calendar_math_proof_en: `${ctx.baseMathEn}; truncation: ${curr.start_date} − 1d = ${truncStr}`,
      multi_source_citations: ctx.citations,
      rule_checks: [
        {
          label_zh: "規則 1–2：排除 STAT/PRN 與同劑量轉床重複",
          label_en: "Rules 1–2: Excluded STAT/PRN & same-regimen transfer",
          passed: false,
          detail_zh: "劑量、頻次或給藥途徑不一致",
          detail_en: "Regimen changed",
        },
        {
          label_zh: "規則 3：日劑量／頻次／途徑變更",
          label_en: "Rule 3: Dose/frequency/route changed",
          passed: true,
          detail_zh: `命中（${prevOrder.dose_raw} ${prevOrder.frequency_raw} ${prevOrder.route} → ${curr.dose_raw} ${curr.frequency_raw} ${curr.route}）→ 分段登錄`,
          detail_en: `Triggered (${prevOrder.dose_raw} ${prevOrder.frequency_raw} ${prevOrder.route} -> ${curr.dose_raw} ${curr.frequency_raw} ${curr.route}) -> Split`,
        },
      ],
    },
  };

  const origEndDt = overlappingSeg.effective_end_dt;
  overlappingSeg.effective_end_dt = truncatedEnd;
  overlappingSeg.nominal_end_dt = truncatedEnd;
  overlappingSeg.leftover_days_accumulated = 0;
  overlappingSeg.reconciliation_note = `Truncated to ${truncStr} due to regimen adjustment.`;
  overlappingSeg.reconciliation_note_zh = `因處方調整截斷結束日至 ${truncStr}。`;
  overlappingSeg.anomaly_ids.push(aid);

  const nextSeg = createSegmentFromOrder(
    curr,
    currStartDt,
    currEndDt,
    hint || overlappingSeg.structured_indication_hint,
    `New EDC row initiated on ${curr.start_date} after regimen adjustment.`,
    `處方調整後自 ${curr.start_date} 起啟用新紀錄。`,
    [aid]
  );
  if (matchingLab) {
    nextSeg.triage_sources.add(
      `${matchingLab.item.includes("Blood Pressure") ? "血壓偏高" : "異常量測"} ${matchingLab.value}`
    );
    nextSeg.triage_sources_en.add(`${matchingLab.item} ${matchingLab.value}`);
  }
  nextSeg.is_prn = false;
  nextSeg.is_stat = false;
  activeSegments.push(nextSeg);

  // Preserve standing order tail when a short inpatient bridge (<=3d) sits strictly inside a longer active order
  const bridgeDays = diffDays(currEndDt, currStartDt) + 1;
  if (INPATIENT_SETTINGS.has(curr.care_setting) && bridgeDays <= 3 && origEndDt.getTime() > currEndDt.getTime()) {
    const tailStartDt = addDays(currEndDt, 1);
    const tailDays = diffDays(origEndDt, tailStartDt) + 1;
    activeSegments.push({
      cmtrt_list: [...overlappingSeg.cmtrt_list],
      source_orders: [prevOrder],
      cmdecod: overlappingSeg.cmdecod,
      rxcui: overlappingSeg.rxcui ?? null,
      atc_code: overlappingSeg.atc_code,
      atc_class: overlappingSeg.atc_class,
      default_indication: overlappingSeg.default_indication,
      triage_category: overlappingSeg.triage_category,
      triage_sources: new Set(overlappingSeg.triage_sources),
      triage_sources_en: new Set(overlappingSeg.triage_sources_en),
      structured_indication_hint: overlappingSeg.structured_indication_hint,
      dose_raw: overlappingSeg.dose_raw,
      dose_value: overlappingSeg.dose_value,
      dose_unit: overlappingSeg.dose_unit,
      frequency_raw: overlappingSeg.frequency_raw,
      route: overlappingSeg.route,
      is_prn: false,
      is_stat: false,
      start_dt: tailStartDt,
      effective_end_dt: origEndDt,
      nominal_end_dt: origEndDt,
      total_days_supply: tailDays,
      leftover_days_accumulated: 0,
      reconciliation_note: `Resumed standing regimen (${formatIsoDate(tailStartDt)} to ${formatIsoDate(origEndDt)}) after short ${bridgeDays}d inpatient bridge.`,
      reconciliation_note_zh: `短期 ${bridgeDays} 天住院橋接結束後，續計原常規療程（${formatIsoDate(tailStartDt)} 至 ${formatIsoDate(origEndDt)}）。`,
      anomaly_ids: [aid],
    });
  }

  return anomaly;
}
