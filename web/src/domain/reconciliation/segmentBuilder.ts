/**
 * Converts reconciled active segments into standardized EDC ConMed proposal rows (ProposedEdcRow[]).
 */

import {
  MultiSourceEhrContext,
  NormalizedOrder,
  ProposedEdcRow,
  SaeHospitalizationEvent,
} from "../types";
import { addDays, formatIsoDate, parseIsoDate } from "../parsers";
import { normalizeCdiscUnit, toCdiscFreqCode } from "../sdtm";
import { ActiveSegment, IncludedTriageCategory } from "./types";

export function buildProposedEdcRows(
  activeSegments: ActiveSegment[],
  startIndex: number,
  trialDay1: string | undefined,
  ehr: MultiSourceEhrContext | undefined,
  hintByOrderId: Map<string, string | null>,
  saeHospitalizationEvents: SaeHospitalizationEvent[]
): ProposedEdcRow[] {
  const ehrDates = [
    ...(ehr?.adt_transfers || []).flatMap((ev) => [ev.in_time.slice(0, 10), (ev.out_time || "").slice(0, 10)]),
    ...(ehr?.labs_vitals || []).map((lv) => lv.date.slice(0, 10)),
  ].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const latestEhrDate = ehrDates.length > 0 ? ehrDates.sort()[ehrDates.length - 1] : "";

  const rows: ProposedEdcRow[] = [];

  for (const seg of activeSegments) {
    const startStr = formatIsoDate(seg.start_dt);
    const prior = Boolean(trialDay1 && startStr < trialDay1);

    let bestCtcaeOrder: NormalizedOrder | null = null;
    for (const so of seg.source_orders) {
      if (so.ctcae_grade !== null && (!bestCtcaeOrder || (bestCtcaeOrder.ctcae_grade ?? 0) < so.ctcae_grade)) {
        bestCtcaeOrder = so;
      }
    }

    const hasAeOrder = seg.source_orders.some((so) => so.triage_category === "AE");
    const hasProhibited = seg.source_orders.some((so) => Boolean(so.is_prohibited));
    const finalSegCat: IncludedTriageCategory =
      seg.triage_category === "PROPHYLAXIS" ? "PROPHYLAXIS" : hasAeOrder ? "AE" : seg.triage_category;

    const bestAeHint =
      seg.source_orders
        .map((so) => (so.triage_category === "AE" ? hintByOrderId.get(so.order_id) : null))
        .find(Boolean) || seg.structured_indication_hint;

    const sourceOrderIds = seg.source_orders.map((s) => s.order_id);
    const rowKey = [...sourceOrderIds].sort().join("+");

    const isMinorPrnSupportive = seg.is_prn && (bestCtcaeOrder?.ctcae_grade ?? 1) <= 1 && finalSegCat !== "AE";
    const saeTriggered =
      !isMinorPrnSupportive &&
      (finalSegCat === "AE" || finalSegCat === "PENDING_PI_CS_NCS") &&
      saeHospitalizationEvents.some((ev) => {
        const inDt = parseIsoDate(ev.date);
        const outDt = ev.end_date ? parseIsoDate(ev.end_date) : addDays(inDt, 3);
        if (Number.isNaN(inDt.getTime())) return false;
        const lowBound = addDays(inDt, -1).getTime();
        const highBound = (Number.isNaN(outDt.getTime()) ? addDays(inDt, 3) : addDays(outDt, 1)).getTime();
        const segMs = seg.start_dt.getTime();
        return segMs >= lowBound && segMs <= highBound;
      });

    const firstSource = seg.source_orders[0];
    const lastSource = seg.source_orders[seg.source_orders.length - 1];
    const isRangeOrCombo = Boolean(firstSource?.is_range_or_combo);
    const exportUnit = normalizeCdiscUnit(firstSource?.orig_dose_unit || seg.dose_unit);
    const exportNum = !isRangeOrCombo && exportUnit ? (firstSource?.orig_dose_value ?? seg.dose_value) : null;
    const displayStart = firstSource?.start_date_partial || startStr;
    const cdiscFreq = toCdiscFreqCode(lastSource?.freq_code || firstSource?.freq_code || "", seg.is_prn, seg.is_stat);

    const segEndStrOut = formatIsoDate(seg.effective_end_dt);
    const isOngoingChronic =
      Boolean(firstSource?.start_date_partial && seg.total_days_supply >= 14) ||
      Boolean(
        latestEhrDate &&
          (finalSegCat === "MH" || (finalSegCat === "PENDING_PI_CS_NCS" && lastSource?.care_setting === "OPD")) &&
          lastSource?.care_setting === "OPD" &&
          !seg.is_prn &&
          !seg.is_stat &&
          seg.total_days_supply >= 21 &&
          segEndStrOut > latestEhrDate
      );

    rows.push({
      edc_id: `CM-${String(startIndex + rows.length + 1).padStart(3, "0")}`,
      row_key: rowKey,
      cmtrt: seg.cmtrt_list[0],
      source_cmtrt_list: [...seg.cmtrt_list],
      cmdecod: seg.cmdecod,
      rxcui: seg.rxcui ?? firstSource?.rxcui ?? null,
      cmclascd: seg.atc_code,
      cmclas: seg.atc_class,
      cmdose: seg.dose_raw,
      cmdose_num: exportNum,
      cmdosu: exportNum !== null ? exportUnit : "",
      cmdosfrq: cdiscFreq || seg.frequency_raw,
      cmroute: seg.route,
      cmstdtc: displayStart,
      cmendtc: isOngoingChronic ? "" : segEndStrOut,
      cmongo: isOngoingChronic ? "Y" : "N",
      prior_to_trial_day1: prior,
      triage_category: finalSegCat,
      triage_sources: Array.from(seg.triage_sources),
      triage_sources_en: Array.from(seg.triage_sources_en),
      ctcae_grade: finalSegCat === "MH" || finalSegCat === "PROPHYLAXIS" ? null : bestCtcaeOrder?.ctcae_grade ?? null,
      ctcae_term: finalSegCat === "MH" || finalSegCat === "PROPHYLAXIS" ? null : bestCtcaeOrder?.ctcae_term ?? null,
      ctcae_rationale_zh:
        finalSegCat === "MH" || finalSegCat === "PROPHYLAXIS" ? null : bestCtcaeOrder?.ctcae_rationale_zh ?? null,
      ctcae_rationale_en:
        finalSegCat === "MH" || finalSegCat === "PROPHYLAXIS" ? null : bestCtcaeOrder?.ctcae_rationale_en ?? null,
      is_prohibited: hasProhibited,
      sae_hospitalization_alert: saeTriggered,
      structured_indication_hint: bestAeHint,
      source_order_ids: sourceOrderIds,
      leftover_days: seg.leftover_days_accumulated,
      anomaly_ids: seg.anomaly_ids,
      reconciliation_note: seg.reconciliation_note,
      reconciliation_note_zh: seg.reconciliation_note_zh,
      default_indication: seg.default_indication,
    });
  }

  return rows;
}
