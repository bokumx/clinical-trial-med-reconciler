/**
 * Deterministic EHR-to-EDC Concomitant Medication Reconciliation Orchestrator (pure, zero I/O).
 */

import {
  DispenseRecord,
  EdcTriageCategory,
  EmarRecord,
  MultiSourceEhrContext,
  NormalizedOrder,
  ProposedEdcRow,
  RawOrderInput,
  ReconciliationAnomaly,
  ReconciliationResult,
} from "../types";
import { INPATIENT_SETTINGS, SETTING_PRIORITY } from "../terminology";
import { diffDays, parseIsoDate } from "../parsers";
import { applyBedTransferRule } from "./bedTransferRule";
import { applyDuplicateOrderRule, applyEarlyRefillRule } from "./duplicateAndRefillRules";
import { detectSaeHospitalizations, normalizeAndTriageOrders } from "./orderNormalizer";
import { buildOverlapContext } from "./overlapContext";
import { applyDischargeTransitionRule, applyPrnStatRule } from "./prnAndDischargeRules";
import { buildProposedEdcRows } from "./segmentBuilder";
import { applyTitrationRule } from "./titrationRule";
import { ActiveSegment, createSegmentFromOrder, isRegimenDifferent } from "./types";

export function reconcileOrdersTS(
  rawOrders: RawOrderInput[],
  trialDay1?: string,
  carryoverMode: "carryover" | "split" = "carryover",
  ehr?: MultiSourceEhrContext
): ReconciliationResult {
  const { allTriaged, hintByOrderId } = normalizeAndTriageOrders(rawOrders, trialDay1, ehr);

  const triageCounts: Record<EdcTriageCategory, number> = {
    EXCLUDE_NON_CONMED: 0,
    MH: 0,
    AE: 0,
    PROPHYLAXIS: 0,
    PENDING_PI_CS_NCS: 0,
  };
  for (const o of allTriaged) triageCounts[o.triage_category]++;

  const excludedOrders = allTriaged.filter((o) => o.triage_category === "EXCLUDE_NON_CONMED");
  const normalized = allTriaged.filter((o) => o.triage_category !== "EXCLUDE_NON_CONMED");
  const saeHospitalizationEvents = detectSaeHospitalizations(ehr, trialDay1);

  const emarMap = new Map<string, EmarRecord>((ehr?.emar_records || []).map((em) => [em.order_id, em]));
  const dispenseMap = new Map<string, DispenseRecord>((ehr?.dispense_records || []).map((dp) => [dp.order_id, dp]));
  const lookup = {
    adtList: ehr?.adt_transfers || [],
    emarMap,
    dispenseMap,
    labsList: ehr?.labs_vitals || [],
  };

  const groups = new Map<string, NormalizedOrder[]>();
  for (const item of normalized) {
    const arr = groups.get(item.cmdecod) || [];
    arr.push(item);
    groups.set(item.cmdecod, arr);
  }

  const anomalies: ReconciliationAnomaly[] = [];
  const edcProposals: ProposedEdcRow[] = [];
  let anomalyCounter = 1;
  const nextAid = () => `ANM-${String(anomalyCounter++).padStart(3, "0")}`;

  for (const items of groups.values()) {
    items.sort((a, b) => {
      if (a.start_date !== b.start_date) return a.start_date.localeCompare(b.start_date);
      const pa = SETTING_PRIORITY[a.care_setting] ?? 9;
      const pb = SETTING_PRIORITY[b.care_setting] ?? 9;
      return pa !== pb ? pa - pb : a.order_id.localeCompare(b.order_id);
    });

    const activeSegments: ActiveSegment[] = [];

    for (const curr of items) {
      const currStartDt = parseIsoDate(curr.start_date);
      const currEndDt = parseIsoDate(curr.end_date);
      const currHint = hintByOrderId.get(curr.order_id) || null;

      // Avoid PRN/STAT shadowing: scheduled orders match overlapping scheduled segment first
      let overlappingSeg: ActiveSegment | null = null;
      if (!(curr.is_prn || curr.is_stat)) {
        for (let i = activeSegments.length - 1; i >= 0; i--) {
          if (
            !(activeSegments[i].is_prn || activeSegments[i].is_stat) &&
            activeSegments[i].effective_end_dt >= currStartDt
          ) {
            overlappingSeg = activeSegments[i];
            break;
          }
        }
      }
      if (!overlappingSeg) {
        for (let i = activeSegments.length - 1; i >= 0; i--) {
          if (activeSegments[i].effective_end_dt >= currStartDt) {
            overlappingSeg = activeSegments[i];
            break;
          }
        }
      }

      if (!overlappingSeg) {
        if (carryoverMode === "carryover" && !(curr.is_prn || curr.is_stat) && curr.care_setting === "OPD") {
          let contiguousSeg: ActiveSegment | null = null;
          for (let i = activeSegments.length - 1; i >= 0; i--) {
            const seg = activeSegments[i];
            const prevOrd = seg.source_orders[seg.source_orders.length - 1];
            if (
              !(seg.is_prn || seg.is_stat) &&
              prevOrd.care_setting === "OPD" &&
              diffDays(currStartDt, seg.effective_end_dt) === 1 &&
              !isRegimenDifferent(prevOrd, curr)
            ) {
              contiguousSeg = seg;
              break;
            }
          }
          if (contiguousSeg) {
            contiguousSeg.effective_end_dt = currEndDt;
            if (currEndDt > contiguousSeg.nominal_end_dt) contiguousSeg.nominal_end_dt = currEndDt;
            contiguousSeg.total_days_supply += curr.days_supply;
            contiguousSeg.source_orders.push(curr);
            if (!contiguousSeg.cmtrt_list.includes(curr.cmtrt)) contiguousSeg.cmtrt_list.push(curr.cmtrt);
            contiguousSeg.reconciliation_note = "Merged consecutive on-time outpatient refill (0-day gap).";
            contiguousSeg.reconciliation_note_zh = "已合併準時連續門診續領（無重疊、0 天間隔）。";
            continue;
          }
        }

        activeSegments.push(createSegmentFromOrder(curr, currStartDt, currEndDt, currHint));
        continue;
      }

      const ctx = buildOverlapContext(overlappingSeg, curr, currStartDt, currEndDt, lookup);
      if (ctx.hasPrnStat) {
        anomalies.push(applyPrnStatRule(ctx, nextAid(), currHint, activeSegments));
      } else if (ctx.isDischargeRx) {
        anomalies.push(applyDischargeTransitionRule(ctx, nextAid(), activeSegments));
      } else if (ctx.isTransfer && !ctx.isTitration) {
        anomalies.push(applyBedTransferRule(ctx, nextAid(), currHint, activeSegments));
      } else if (ctx.isTitration) {
        anomalies.push(applyTitrationRule(ctx, nextAid(), currHint, activeSegments));
      } else {
        const isInpatientOverlap =
          INPATIENT_SETTINGS.has(ctx.prevOrder.care_setting) || INPATIENT_SETTINGS.has(curr.care_setting);
        const prevReturned = Boolean(ctx.prevDisp && /RETURNED_TRANSFER|CANCELLED/i.test(ctx.prevDisp.status));
        if (
          (curr.start_date === ctx.prevOrder.start_date && ctx.prevOrder.care_setting === curr.care_setting) ||
          isInpatientOverlap ||
          prevReturned
        ) {
          anomalies.push(applyDuplicateOrderRule(ctx, nextAid(), isInpatientOverlap));
        } else {
          anomalies.push(applyEarlyRefillRule(ctx, nextAid(), carryoverMode, currHint, activeSegments));
        }
      }
    }

    edcProposals.push(
      ...buildProposedEdcRows(
        activeSegments,
        edcProposals.length,
        trialDay1,
        ehr,
        hintByOrderId,
        saeHospitalizationEvents
      )
    );
  }

  return {
    all_triaged_orders: allTriaged,
    excluded_orders: excludedOrders,
    normalized_orders: normalized,
    anomalies,
    edc_proposals: edcProposals,
    triage_counts: triageCounts,
    sae_hospitalization_events: saeHospitalizationEvents,
    summary: {
      total_raw_orders: allTriaged.length,
      total_excluded_orders: excludedOrders.length,
      total_included_orders: normalized.length,
      total_proposed_edc_rows: edcProposals.length,
      total_anomalies: anomalies.length,
      cross_brand_duplicates_caught: anomalies.filter((a) => a.cross_brand_caught).length,
      total_leftover_days_detected:
        carryoverMode === "carryover"
          ? edcProposals.reduce((acc, r) => acc + r.leftover_days, 0)
          : anomalies.reduce((acc, a) => acc + (a.leftover_days || 0), 0),
    },
  };
}
