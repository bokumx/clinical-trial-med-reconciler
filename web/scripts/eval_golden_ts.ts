/**
 * Headless TypeScript runner invoked by scripts/verify_cross_lang_parity.py.
 * Evaluates all 150 golden vectors + built-in longitudinal cases through web/src/domain/
 * and emits canonical JSON to stdout for exact field-by-field comparison against conmed_engine.
 */

import goldenSuite from "@shared/contracts/golden_reconciliation_suite.v1.json";
import longitudinalCases from "../src/data/longitudinalCases.json";
import {
  MultiSourceEhrContext,
  RawOrderInput,
  ReconciliationResult,
  formatIsoDate,
  parseDose,
  parseFrequency,
  parsePartialOrFullDate,
  reconcileOrdersTS,
  scrubNegatedClauses,
  standardizeDrug,
} from "../src/domain";

function projectReconciliation(res: ReconciliationResult) {
  return {
    triage_counts: res.triage_counts,
    excluded_order_ids: res.excluded_orders.map((o) => o.order_id),
    anomalies: res.anomalies.map((a) => ({
      anomaly_id: a.anomaly_id,
      type: a.type,
      severity: a.severity,
      cmdecod: a.cmdecod,
      atc_code: a.atc_code,
      order_ids: a.order_ids,
      cross_brand_caught: a.cross_brand_caught,
      overlap_days: a.overlap_days,
      leftover_days: a.leftover_days,
      mpr: a.mpr,
      carryover_end_date: a.carryover_end_date,
      emar_contradicted: a.summary_en.includes("CONTRADICTED"),
    })),
    edc_proposals: res.edc_proposals.map((r) => ({
      edc_id: r.edc_id,
      row_key: r.row_key,
      cmtrt: r.cmtrt,
      source_cmtrt_list: r.source_cmtrt_list,
      cmdecod: r.cmdecod,
      rxcui: r.rxcui ?? null,
      cmclascd: r.cmclascd,
      cmdose: r.cmdose,
      cmdose_num: r.cmdose_num,
      cmdosu: r.cmdosu,
      cmdosfrq: r.cmdosfrq,
      cmroute: r.cmroute,
      cmstdtc: r.cmstdtc,
      cmendtc: r.cmendtc,
      cmongo: r.cmongo,
      prior_to_trial_day1: r.prior_to_trial_day1,
      triage_category: r.triage_category,
      ctcae_grade: r.ctcae_grade,
      ctcae_term: r.ctcae_term,
      is_prohibited: Boolean(r.is_prohibited),
      sae_hospitalization_alert: Boolean(r.sae_hospitalization_alert),
      source_order_ids: r.source_order_ids,
      leftover_days: r.leftover_days,
      anomaly_ids: r.anomaly_ids,
    })),
    summary: res.summary,
  };
}

const output = {
  terminology: Object.fromEntries(
    goldenSuite.terminology_vectors.map((v) => {
      const r = standardizeDrug(v.input.raw_name, v.input.route || "");
      return [
        v.id,
        {
          cmtrt: r.cmtrt,
          cmdecod: r.cmdecod,
          atc_code: r.atc_code,
          rxcui: r.rxcui,
          is_mapped: r.is_mapped,
          is_non_conmed: r.is_non_conmed,
        },
      ];
    })
  ),
  dose: Object.fromEntries(
    goldenSuite.dose_parser_vectors.map((v) => {
      const d = parseDose(v.input);
      return [
        v.id,
        {
          value: d.value,
          unit: d.unit,
          orig_value: d.origValue,
          orig_unit: d.origUnit,
          is_range_or_combo: d.isRangeOrCombo,
        },
      ];
    })
  ),
  frequency: Object.fromEntries(
    goldenSuite.frequency_parser_vectors.map((v) => {
      const f = parseFrequency(v.input);
      return [
        v.id,
        {
          base_code: f.base_code,
          daily_multiplier: f.daily_multiplier,
          is_prn: f.is_prn,
          is_stat: f.is_stat,
        },
      ];
    })
  ),
  date: Object.fromEntries(
    goldenSuite.date_parser_vectors.map((v) => {
      const p = parsePartialOrFullDate(v.input);
      const valid = !Number.isNaN(p.anchorDt.getTime());
      return [
        v.id,
        {
          valid,
          iso_display: valid ? p.isoDisplay : "",
          sort_date: valid ? formatIsoDate(p.anchorDt) : "",
          is_partial: valid ? p.isPartial : false,
        },
      ];
    })
  ),
  negex: Object.fromEntries(
    goldenSuite.negex_vectors.map((v) => [v.id, scrubNegatedClauses(v.input)])
  ),
  reconciliation: Object.fromEntries(
    goldenSuite.reconciliation_vectors.map((v) => {
      const res = reconcileOrdersTS(
        v.orders as RawOrderInput[],
        v.trial_day1,
        v.carryover_mode as "carryover" | "split",
        (v as { ehr_context?: MultiSourceEhrContext }).ehr_context
      );
      return [v.id, projectReconciliation(res)];
    })
  ),
  longitudinal_cases: Object.fromEntries(
    longitudinalCases.flatMap((c) => {
      const ehr: MultiSourceEhrContext = {
        adt_transfers: c.adt_transfers,
        emar_records: c.emar_records,
        dispense_records: c.dispense_records,
        diagnoses_icd10: c.diagnoses_icd10,
        labs_vitals: c.labs_vitals,
        procedures: c.procedures,
        allergies: c.allergies,
        protocol_config: c.protocol_config as MultiSourceEhrContext["protocol_config"],
      };
      return (["carryover", "split"] as const).map((mode) => [
        `${c.id}__${mode}`,
        projectReconciliation(reconcileOrdersTS(c.orders as RawOrderInput[], c.trial_day1, mode, ehr)),
      ]);
    })
  ),
};

process.stdout.write(JSON.stringify(output));
