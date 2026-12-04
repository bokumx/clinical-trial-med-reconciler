/**
 * Cross-table structured overlap context builder (CPOE, eMAR, Dispense, ADT, Labs/Vitals).
 */

import {
  AdtTransfer,
  DispenseRecord,
  EmarRecord,
  LabVitalRecord,
  MultiSourceCitation,
  NormalizedOrder,
  ReconciliationAnomaly,
} from "../types";
import { diffDays, formatIsoDate, parseIsoDate } from "../parsers";
import { ActiveSegment, isCareTransitionOrTransfer, isRegimenDifferent } from "./types";

export interface OverlapContext {
  overlappingSeg: ActiveSegment;
  prevOrder: NormalizedOrder;
  curr: NormalizedOrder;
  currStartDt: Date;
  currEndDt: Date;
  segEndStr: string;
  dayGap: number;
  overlapDays: number;
  overlapStartStr: string;
  overlapEndStr: string;
  crossBrand: boolean;
  unit1: string;
  unit2: string;
  orderSpans: ReconciliationAnomaly["order_spans"];
  termProofZh: string;
  termProofEn: string;
  baseMathZh: string;
  baseMathEn: string;
  citations: MultiSourceCitation[];
  prevEmar: EmarRecord | undefined;
  currEmar: EmarRecord | undefined;
  prevDisp: DispenseRecord | undefined;
  matchingTransfer: AdtTransfer | undefined;
  matchingDischarge: AdtTransfer | undefined;
  matchingLab: LabVitalRecord | undefined;
  hasPrnStat: boolean;
  isDischargeRx: boolean;
  isTransfer: boolean;
  isTitration: boolean;
}

export interface StructuredEhrLookup {
  adtList: AdtTransfer[];
  emarMap: Map<string, EmarRecord>;
  dispenseMap: Map<string, DispenseRecord>;
  labsList: LabVitalRecord[];
}

export function buildOverlapContext(
  overlappingSeg: ActiveSegment,
  curr: NormalizedOrder,
  currStartDt: Date,
  currEndDt: Date,
  lookup: StructuredEhrLookup
): OverlapContext {
  const prevOrder = overlappingSeg.source_orders[overlappingSeg.source_orders.length - 1];
  const prevStartDt = parseIsoDate(prevOrder.start_date);
  const segEndStr = formatIsoDate(overlappingSeg.effective_end_dt);
  const dayGap = diffDays(currStartDt, prevStartDt);

  let overlapDays = diffDays(overlappingSeg.effective_end_dt, currStartDt) + 1;
  if (curr.start_date === prevOrder.start_date) {
    overlapDays = Math.min(
      diffDays(overlappingSeg.effective_end_dt, overlappingSeg.start_dt) + 1,
      curr.days_supply
    );
  } else if (currEndDt.getTime() < overlappingSeg.effective_end_dt.getTime()) {
    overlapDays = Math.min(overlapDays, curr.days_supply);
  }

  const overlapStartStr = curr.start_date;
  const overlapEndDt =
    currEndDt.getTime() < overlappingSeg.effective_end_dt.getTime()
      ? currEndDt
      : overlappingSeg.effective_end_dt;
  const overlapEndStr = formatIsoDate(overlapEndDt);
  const crossBrand = prevOrder.cmtrt.toLowerCase() !== curr.cmtrt.toLowerCase();

  const unit1 = prevOrder.prescriber_dept || prevOrder.care_setting;
  const unit2 = curr.prescriber_dept || curr.care_setting;
  const orderSpans: ReconciliationAnomaly["order_spans"] = [
    {
      order_id: prevOrder.order_id,
      unit: unit1,
      cmtrt: prevOrder.cmtrt,
      regimen: `${prevOrder.dose_raw} ${prevOrder.frequency_raw} ${prevOrder.route}`,
      start_date: prevOrder.start_date,
      end_date: prevOrder.end_date,
      days: prevOrder.days_supply,
    },
    {
      order_id: curr.order_id,
      unit: unit2,
      cmtrt: curr.cmtrt,
      regimen: `${curr.dose_raw} ${curr.frequency_raw} ${curr.route}`,
      start_date: curr.start_date,
      end_date: curr.end_date,
      days: curr.days_supply,
    },
  ];

  const termProofZh = crossBrand
    ? `${prevOrder.order_id}「${prevOrder.cmtrt}」與 ${curr.order_id}「${curr.cmtrt}」透過 WHO ATC 映射至同一成分 ${curr.cmdecod}（${curr.atc_code}）。`
    : `${prevOrder.order_id} 與 ${curr.order_id} 皆為「${curr.cmtrt}」（${curr.cmdecod}，WHO ATC: ${curr.atc_code}）。`;
  const termProofEn = crossBrand
    ? `${prevOrder.order_id} ("${prevOrder.cmtrt}") and ${curr.order_id} ("${curr.cmtrt}") map via WHO ATC to ${curr.cmdecod} (${curr.atc_code}).`
    : `${prevOrder.order_id} and ${curr.order_id} both prescribe "${curr.cmtrt}" (${curr.cmdecod}, WHO ATC: ${curr.atc_code}).`;

  const baseMathZh = `${prevOrder.order_id} [${prevOrder.start_date} ~ ${segEndStr}] ∩ ${curr.order_id} [${curr.start_date} ~ ${curr.end_date}] → 重疊 ${overlapStartStr} ~ ${overlapEndStr}（${overlapDays} 天）`;
  const baseMathEn = `${prevOrder.order_id} [${prevOrder.start_date} ~ ${segEndStr}] ∩ ${curr.order_id} [${curr.start_date} ~ ${curr.end_date}] → overlap ${overlapStartStr} ~ ${overlapEndStr} (${overlapDays}d)`;

  const citations: MultiSourceCitation[] = [
    {
      source: "CPOE",
      text_zh: `${prevOrder.order_id}（${unit1}，${prevOrder.start_date} ~ ${prevOrder.end_date}，共 ${prevOrder.days_supply} 天）與 ${curr.order_id}（${unit2}，${curr.start_date} ~ ${curr.end_date}，共 ${curr.days_supply} 天）區間重疊 ${overlapDays} 天。`,
      text_en: `${prevOrder.order_id} (${unit1}, ${prevOrder.start_date} ~ ${prevOrder.end_date}, ${prevOrder.days_supply}d) overlaps ${curr.order_id} (${unit2}, ${curr.start_date} ~ ${curr.end_date}, ${curr.days_supply}d) by ${overlapDays}d.`,
    },
  ];

  const prevEmar = lookup.emarMap.get(prevOrder.order_id);
  const currEmar = lookup.emarMap.get(curr.order_id);
  if (prevEmar) {
    citations.push({
      source: "eMAR",
      text_zh: `${prevOrder.order_id} 實際給藥 ${prevEmar.doses_given} 劑（最後給藥 ${prevEmar.last_admin}，狀態：${prevEmar.status}）— ${prevEmar.note_zh}`,
      text_en: `${prevOrder.order_id} administered ${prevEmar.doses_given} dose(s), last given ${prevEmar.last_admin} (${prevEmar.status}).`,
    });
  }
  if (currEmar) {
    citations.push({
      source: "eMAR",
      text_zh: `${curr.order_id} 實際給藥 ${currEmar.doses_given} 劑（${currEmar.first_admin} ~ ${currEmar.last_admin}）— ${currEmar.note_zh}`,
      text_en: `${curr.order_id} administered ${currEmar.doses_given} dose(s) (${currEmar.first_admin} ~ ${currEmar.last_admin}).`,
    });
  }

  const prevDisp = lookup.dispenseMap.get(prevOrder.order_id);
  const currDisp = lookup.dispenseMap.get(curr.order_id);
  if (prevDisp) {
    citations.push({
      source: "Dispense",
      text_zh: `${prevDisp.pharmacy_unit}（${prevDisp.dispense_date}）：${prevOrder.order_id} 調劑狀態 ${prevDisp.status}（實發 ${prevDisp.quantity_days} 天量）— ${prevDisp.note_zh}`,
      text_en: `${prevDisp.pharmacy_unit} (${prevDisp.dispense_date}): ${prevOrder.order_id} ${prevDisp.status} (${prevDisp.quantity_days}d dispensed).`,
    });
  }
  if (currDisp) {
    citations.push({
      source: "Dispense",
      text_zh: `${currDisp.pharmacy_unit}（${currDisp.dispense_date}）：${curr.order_id} 調劑狀態 ${currDisp.status}（實發 ${currDisp.quantity_days} 天量）— ${currDisp.note_zh}`,
      text_en: `${currDisp.pharmacy_unit} (${currDisp.dispense_date}): ${curr.order_id} ${currDisp.status} (${currDisp.quantity_days}d dispensed).`,
    });
  }

  const transferCandidates = lookup.adtList.filter(
    (ev) =>
      (ev.event_type === "BED_TRANSFER" || ev.event_type === "INPATIENT_ADMIT" || ev.event_type === "ICU_ADMIT") &&
      ev.in_time.slice(0, 10) === curr.start_date
  );
  const matchingTransfer =
    transferCandidates.find(
      (ev) =>
        curr.prescriber_dept &&
        (ev.care_unit.toLowerCase().includes(curr.prescriber_dept.toLowerCase()) ||
          curr.prescriber_dept.toLowerCase().includes(ev.care_unit.toLowerCase()))
    ) || transferCandidates[0];

  const matchingDischarge = lookup.adtList.find((ev) => {
    if (ev.event_type !== "DISCHARGE") return false;
    const dDt = parseIsoDate(ev.in_time.slice(0, 10));
    if (Number.isNaN(dDt.getTime())) return false;
    const delta = diffDays(dDt, currStartDt);
    return delta === 0 || delta === 1;
  });

  const matchingLab = lookup.labsList.find(
    (lv) =>
      lv.flag !== "NORMAL" &&
      lv.linked_drugs.includes(curr.cmdecod) &&
      Math.abs(diffDays(currStartDt, parseIsoDate(lv.date))) <= 2
  );

  const hasPrnStat = prevOrder.is_stat || prevOrder.is_prn || curr.is_stat || curr.is_prn;
  const isDischargeRx =
    (prevOrder.care_setting === "WARD" || prevOrder.care_setting === "ICU") &&
    curr.care_setting === "OPD" &&
    (unit2.toLowerCase().includes("discharge") || Boolean(matchingDischarge));

  return {
    overlappingSeg,
    prevOrder,
    curr,
    currStartDt,
    currEndDt,
    segEndStr,
    dayGap,
    overlapDays,
    overlapStartStr,
    overlapEndStr,
    crossBrand,
    unit1,
    unit2,
    orderSpans,
    termProofZh,
    termProofEn,
    baseMathZh,
    baseMathEn,
    citations,
    prevEmar,
    currEmar,
    prevDisp,
    matchingTransfer,
    matchingDischarge,
    matchingLab,
    hasPrnStat,
    isDischargeRx,
    isTransfer: isCareTransitionOrTransfer(prevOrder, curr, dayGap),
    isTitration: isRegimenDifferent(prevOrder, curr),
  };
}
