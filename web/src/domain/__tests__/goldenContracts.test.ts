import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import goldenSuite from "@shared/contracts/golden_reconciliation_suite.v1.json";
import {
  formatIsoDate,
  normalizeRouteGroup,
  parseDose,
  parseFrequency,
  parsePartialOrFullDate,
  reconcileOrdersTS,
  scrubNegatedClauses,
  standardizeDrug,
  toCdiscRoute,
} from "../index";
import {
  SAMPLE_UPLOAD_CSV,
  csvCell,
  parseOrdersCsv,
} from "../../adapters";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOMAIN_DIR = path.resolve(__dirname, "..");
const ADAPTERS_DIR = path.resolve(__dirname, "../../adapters");

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(full));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("Shared SSOT Golden Contracts — Terminology (44 vectors)", () => {
  for (const vec of goldenSuite.terminology_vectors) {
    it(`${vec.id}: ${vec.description}`, () => {
      const res = standardizeDrug(vec.input.raw_name, vec.input.route || "");
      const exp = vec.expected as Record<string, unknown>;
      if ("cmdecod" in exp) expect(res.cmdecod).toBe(exp.cmdecod);
      if ("atc_code" in exp) expect(res.atc_code).toBe(exp.atc_code);
      if ("rxcui" in exp) expect(res.rxcui).toBe(exp.rxcui);
      if ("is_mapped" in exp) expect(res.is_mapped).toBe(exp.is_mapped);
      if ("is_non_conmed" in exp) expect(res.is_non_conmed).toBe(exp.is_non_conmed);
    });
  }
});

describe("Shared SSOT Golden Contracts — 5-Field Dose Parser (24 vectors)", () => {
  for (const vec of goldenSuite.dose_parser_vectors) {
    it(`${vec.id}: parseDose("${vec.input}")`, () => {
      const got = parseDose(vec.input);
      expect(got.value).toBe(vec.expected.value);
      expect(got.unit).toBe(vec.expected.unit);
      expect(got.origValue).toBe(vec.expected.orig_value);
      expect(got.origUnit).toBe(vec.expected.orig_unit);
      expect(got.isRangeOrCombo).toBe(vec.expected.is_range_or_combo);
    });
  }
});

describe("Shared SSOT Golden Contracts — Frequency Parser (24 vectors)", () => {
  for (const vec of goldenSuite.frequency_parser_vectors) {
    it(`${vec.id}: parseFrequency("${vec.input}")`, () => {
      const got = parseFrequency(vec.input);
      expect(got.base_code).toBe(vec.expected.base_code);
      expect(got.is_prn).toBe(vec.expected.is_prn);
      expect(got.is_stat).toBe(vec.expected.is_stat);
      if (vec.expected.daily_multiplier === null) {
        expect(got.daily_multiplier).toBeNull();
      } else {
        expect(got.daily_multiplier).not.toBeNull();
        expect(Math.abs((got.daily_multiplier ?? 0) - vec.expected.daily_multiplier)).toBeLessThan(1e-3);
      }
    });
  }
});

describe("Shared SSOT Golden Contracts — Date & ROC Parser (16 vectors)", () => {
  for (const vec of goldenSuite.date_parser_vectors) {
    it(`${vec.id}: parsePartialOrFullDate("${vec.input}")`, () => {
      const got = parsePartialOrFullDate(vec.input);
      if (!vec.expected.valid) {
        expect(Number.isNaN(got.anchorDt.getTime())).toBe(true);
      } else {
        expect(Number.isNaN(got.anchorDt.getTime())).toBe(false);
        expect(got.isoDisplay).toBe(vec.expected.iso_display);
        expect(formatIsoDate(got.anchorDt)).toBe(vec.expected.sort_date);
        expect(got.isPartial).toBe(vec.expected.is_partial);
      }
    });
  }
});

describe("Shared SSOT Golden Contracts — Bilingual NegEx v2 (14 vectors)", () => {
  for (const vec of goldenSuite.negex_vectors) {
    it(`${vec.id}: scrubNegatedClauses`, () => {
      const cleaned = scrubNegatedClauses(vec.input).toLowerCase();
      for (const term of vec.expected.must_contain) {
        expect(cleaned).toContain(term.toLowerCase());
      }
      for (const term of vec.expected.must_not_contain) {
        expect(cleaned).not.toContain(term.toLowerCase());
      }
    });
  }
});

describe("Shared SSOT Golden Contracts — Temporal Reconciliation & Multi-Source Triage (28 vectors)", () => {
  for (const vec of goldenSuite.reconciliation_vectors) {
    it(`${vec.id}: ${vec.description}`, () => {
      const res = reconcileOrdersTS(
        vec.orders,
        vec.trial_day1,
        vec.carryover_mode as "carryover" | "split",
        (vec as { ehr_context?: Parameters<typeof reconcileOrdersTS>[3] }).ehr_context
      );
      const exp = vec.expected as Record<string, unknown>;

      if ("anomaly_types" in exp) {
        expect(res.anomalies.map((a) => a.type)).toEqual(exp.anomaly_types);
      }
      if ("excluded_count" in exp) {
        expect(res.excluded_orders.length).toBe(exp.excluded_count);
      }
      if ("cross_brand_caught" in exp) {
        expect(res.anomalies.map((a) => a.cross_brand_caught)).toEqual(exp.cross_brand_caught);
      }
      if ("mpr" in exp) {
        expect(res.anomalies.map((a) => a.mpr)).toEqual(exp.mpr);
      }
      if ("edc_count" in exp) {
        expect(res.edc_proposals.length).toBe(exp.edc_count);
      }
      if ("edc_segments" in exp) {
        const expectedSegs = exp.edc_segments as Array<Record<string, unknown>>;
        expectedSegs.forEach((segExp, idx) => {
          const gotSeg = res.edc_proposals[idx];
          for (const [k, v] of Object.entries(segExp)) {
            expect((gotSeg as unknown as Record<string, unknown>)[k]).toBe(v);
          }
        });
      }
      if (exp.emar_contradicted) {
        expect(res.anomalies[0].summary_en).toContain("CONTRADICTED");
        expect(res.edc_proposals.every((r) => !r.reconciliation_note.includes("eMAR verified"))).toBe(true);
      }
    });
  }
});

describe("Domain Architectural Guards & Adapters", () => {
  it("formally separates PO and NG in both route groups and CDISC CMROUTE CT", () => {
    expect(normalizeRouteGroup("PO")).toBe("PO");
    expect(normalizeRouteGroup("NG")).toBe("NG");
    expect(normalizeRouteGroup("PO")).not.toBe(normalizeRouteGroup("NG"));
    expect(toCdiscRoute("PO")).toBe("ORAL");
    expect(toCdiscRoute("NG")).toBe("NASOGASTRIC");
  });

  it("keeps every domain & adapter source module strictly under 300 lines", () => {
    const files = [...listTsFiles(DOMAIN_DIR), ...listTsFiles(ADAPTERS_DIR)];
    expect(files.length).toBeGreaterThanOrEqual(20);
    for (const file of files) {
      const lineCount = fs.readFileSync(file, "utf-8").split("\n").length;
      expect(lineCount, `${path.relative(DOMAIN_DIR, file)} exceeded 300 lines (${lineCount})`).toBeLessThan(300);
    }
  });

  it("keeps web/src/domain/ 100% pure with zero browser/network I/O references", () => {
    const forbidden = /\b(window|document|fetch|localStorage|sessionStorage|XMLHttpRequest|Blob)\b/;
    for (const file of listTsFiles(DOMAIN_DIR)) {
      const src = fs.readFileSync(file, "utf-8");
      expect(forbidden.test(src), `Browser/I/O global detected in pure domain file ${file}`).toBe(false);
    }
  });

  it("parses standard & generic EHR prescription CSV schemas and neutralizes CSV formula injection", () => {
    const std = parseOrdersCsv(SAMPLE_UPLOAD_CSV);
    expect(std.detectedFormat).toBe("standard");
    expect(std.orders.length).toBe(5);

    const genericEhrCsv = [
      "subject_id,pharmacy_id,starttime,stoptime,drug,dose_val_rx,dose_unit_rx,doses_per_24_hrs,route,careunit",
      "SUBJ-SYN-01,1001,2026-02-05 09:00:00,2026-03-04 09:00:00,Amlodipine,5,mg,1,PO,Outpatient Clinic",
      "SUBJ-SYN-01,1002,2026-03-14 21:30:00,2026-03-16 21:30:00,Acetaminophen,500,mg,4,PO,Emergency Department",
    ].join("\n");
    const ehrParsed = parseOrdersCsv(genericEhrCsv);
    expect(ehrParsed.detectedFormat).toBe("ehr-rx-export");
    expect(ehrParsed.orders.length).toBe(2);
    expect(ehrParsed.subjectIds).toEqual(["SUBJ-SYN-01"]);

    expect(csvCell("=SUM(A1:A2)")).toBe("\"'=SUM(A1:A2)\"");
    expect(csvCell("+1234")).toBe("\"'+1234\"");
  });
});
