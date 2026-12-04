/**
 * Raw-order normalization + Stage 2 triage wiring and ICH E2A hospitalization SAE detection.
 */

import {
  MultiSourceEhrContext,
  NormalizedOrder,
  RawOrderInput,
  SaeHospitalizationEvent,
} from "../types";
import { standardizeDrug } from "../terminology";
import { addDays, formatIsoDate, parseDose, parseFrequency, parsePartialOrFullDate } from "../parsers";
import { triageOrder } from "../triage";

export function detectSaeHospitalizations(
  ehr: MultiSourceEhrContext | undefined,
  trialDay1: string | undefined
): SaeHospitalizationEvent[] {
  const events: SaeHospitalizationEvent[] = [];
  for (const ev of ehr?.adt_transfers || []) {
    const evDate = (ev.in_time || "").slice(0, 10);
    const evOutDate = (ev.out_time || "").slice(0, 10);
    if (
      (ev.event_type === "INPATIENT_ADMIT" || ev.event_type === "ICU_ADMIT") &&
      /^\d{4}-\d{2}-\d{2}$/.test(evDate) &&
      (!trialDay1 || evDate >= trialDay1)
    ) {
      events.push({
        date: evDate,
        end_date: /^\d{4}-\d{2}-\d{2}$/.test(evOutDate) ? evOutDate : undefined,
        care_unit: ev.care_unit,
        reason_zh: `試驗期間住院事件（${evDate} 收治 ${ev.care_unit}）：依 ICH E2A，住院本身即符合 SAE 嚴重性標準（與 CTCAE 嚴重度分級獨立），須於 PI 獲知起 24 小時內評估 SAE 通報。`,
        reason_en: `Post-Day 1 Hospitalization (${evDate}, ${ev.care_unit}): inpatient admission independently meets ICH E2A SAE seriousness criteria (distinct from CTCAE severity); evaluate 24h SAE reporting from PI awareness.`,
      });
    }
  }
  return events;
}

export function normalizeAndTriageOrders(
  rawOrders: RawOrderInput[],
  trialDay1: string | undefined,
  ehr: MultiSourceEhrContext | undefined
): { allTriaged: NormalizedOrder[]; hintByOrderId: Map<string, string | null> } {
  const hintByOrderId = new Map<string, string | null>();
  const protocol = ehr?.protocol_config;

  const ipDates = new Set<string>();
  for (const o of rawOrders) {
    const std = standardizeDrug(o.drug_name_raw, o.route || "");
    const rawLower = (o.drug_name_raw || "").toLowerCase();
    const isIp =
      std.atc_code === "STUDY-IP" ||
      (!std.is_mapped &&
        Boolean(
          protocol?.study_drug_keywords?.some(
            (kw) => kw.trim().length > 0 && rawLower.includes(kw.trim().toLowerCase())
          )
        ));
    if (isIp && o.start_date) {
      const dStr = formatIsoDate(parsePartialOrFullDate(o.start_date).anchorDt);
      if (dStr) ipDates.add(dStr);
    }
  }

  const allTriaged: NormalizedOrder[] = rawOrders
    .filter((o) => !Number.isNaN(parsePartialOrFullDate(o.start_date).anchorDt.getTime()))
    .map((o, idx) => {
      const std = standardizeDrug(o.drug_name_raw, o.route || "");
      const { value: doseVal, unit: doseUnit, origValue, origUnit, isRangeOrCombo } = parseDose(o.dose);
      const rawFreq = o.frequency !== undefined && o.frequency !== null ? String(o.frequency) : "QD";
      const freqInfo = parseFrequency(rawFreq);
      const dateInfo = parsePartialOrFullDate(o.start_date);
      const startDt = dateInfo.anchorDt;
      const rawDaysNum = Number(o.days_supply);
      let daysSupply = Number.isFinite(rawDaysNum) && rawDaysNum > 0 ? Math.max(Math.round(rawDaysNum), 1) : 1;
      let endDt = addDays(startDt, daysSupply - 1);
      if (freqInfo.is_stat) {
        daysSupply = 1;
        endDt = startDt;
      }

      const base = {
        order_id: o.order_id || `ORD-${String(idx + 1).padStart(3, "0")}`,
        cmtrt: std.cmtrt,
        cmdecod: std.cmdecod,
        atc_code: std.atc_code,
        rxcui: std.rxcui,
        atc_class: std.atc_class,
        atc_class_zh: std.atc_class_zh,
        matched_alias: std.matched_alias,
        default_indication: std.default_indication,
        is_mapped: std.is_mapped,
        is_non_conmed: std.is_non_conmed,
        dose_raw: (o.dose || "").trim(),
        dose_value: doseVal,
        dose_unit: doseUnit,
        orig_dose_value: origValue,
        orig_dose_unit: origUnit,
        is_range_or_combo: isRangeOrCombo,
        daily_dose:
          doseVal !== null && freqInfo.daily_multiplier !== null
            ? Number((doseVal * freqInfo.daily_multiplier).toFixed(4))
            : null,
        frequency_raw: rawFreq.trim(),
        freq_code: freqInfo.base_code,
        is_prn: freqInfo.is_prn,
        is_stat: freqInfo.is_stat,
        route: (o.route || "").trim().toUpperCase(),
        care_setting: (o.care_setting || "OPD").trim().toUpperCase(),
        prescriber_dept: (o.prescriber_dept || "").trim(),
        start_date: formatIsoDate(startDt),
        start_date_partial: dateInfo.isPartial ? dateInfo.isoDisplay : undefined,
        end_date: formatIsoDate(endDt),
        days_supply: daysSupply,
      };

      const tri = triageOrder(base, trialDay1, ehr, ipDates);
      hintByOrderId.set(base.order_id, tri.indicationHint);

      return {
        ...base,
        is_non_conmed: tri.category === "EXCLUDE_NON_CONMED",
        triage_category: tri.category,
        triage_reason_zh: tri.reason_zh,
        triage_reason_en: tri.reason_en,
        triage_sources: tri.sources_zh,
        triage_sources_en: tri.sources_en,
        ctcae_grade: tri.ctcae_grade,
        ctcae_term: tri.ctcae_term,
        ctcae_rationale_zh: tri.ctcae_rationale_zh,
        ctcae_rationale_en: tri.ctcae_rationale_en,
        is_prohibited: tri.is_prohibited,
      };
    });

  return { allTriaged, hintByOrderId };
}
