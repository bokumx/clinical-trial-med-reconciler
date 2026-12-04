/**
 * Zero-Dependency Mini Pinnacle 21 CDISC SDTM IG v3.4 Validator (12 Rules: SD0001–SD0012).
 * Pure domain module (zero I/O) running live in Stage 4 to surface `12/12 PASS` or rule diagnostics.
 */

import { ALLOWED_CDISC_FREQS, ALLOWED_CDISC_ROUTES, ALLOWED_CDISC_UNITS } from "./ctMapping";
import { computeStudyDay } from "./sdtmExporter";
import { SdtmPackage, SdtmRuleResult, SdtmValidationReport } from "./sdtmTypes";

const ISO_PARTIAL_OR_FULL_RE = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/;
const FULL_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const QNAM_RE = /^[A-Z][A-Z0-9]{0,7}$/;

function isValidIsoCalendarDate(raw: string): boolean {
  if (!ISO_PARTIAL_OR_FULL_RE.test(raw)) return false;
  if (!FULL_ISO_RE.test(raw)) return true;
  const [y, m, d] = raw.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function validateSdtmPackage(pkg: SdtmPackage): SdtmValidationReport {
  const cmSeqSet = new Set(pkg.cm.map((r) => r.CMSEQ));
  const rules: SdtmRuleResult[] = [];

  const pushRule = (
    ruleId: string,
    severity: "ERROR" | "WARNING",
    titleZh: string,
    titleEn: string,
    violations: string[]
  ) => {
    rules.push({ ruleId, severity, titleZh, titleEn, passed: violations.length === 0, violations });
  };

  // SD0001: Required core identifiers
  const v1: string[] = [];
  for (const r of pkg.cm) {
    if (!r.STUDYID.trim() || r.DOMAIN !== "CM" || !r.USUBJID.trim() || !r.CMTRT.trim() || !r.CMDECOD.trim()) {
      v1.push(`CMSEQ=${r.CMSEQ}: missing STUDYID/DOMAIN/USUBJID/CMTRT/CMDECOD`);
    }
  }
  pushRule("SD0001", "ERROR", "必填核心識別欄位（STUDYID/DOMAIN/USUBJID/CMTRT/CMDECOD）", "Required Core CM Identifiers", v1);

  // SD0002: Unique (USUBJID, CMSEQ) positive integer keys
  const v2: string[] = [];
  const seenKeys = new Set<string>();
  for (const r of pkg.cm) {
    if (!Number.isInteger(r.CMSEQ) || r.CMSEQ <= 0) {
      v2.push(`Invalid CMSEQ=${r.CMSEQ}`);
    }
    const key = `${r.USUBJID}::${r.CMSEQ}`;
    if (seenKeys.has(key)) v2.push(`Duplicate (USUBJID, CMSEQ) key: ${key}`);
    seenKeys.add(key);
  }
  pushRule("SD0002", "ERROR", "受試者序號唯一性（USUBJID + CMSEQ）", "Unique (USUBJID, CMSEQ) Key", v2);

  // SD0003: Strict No Study Day 0 & exact formula match against RFSTDTC
  const v3: string[] = [];
  for (const r of pkg.cm) {
    if (r.CMSTDY === 0 || r.CMENDY === 0) {
      v3.push(`CMSEQ=${r.CMSEQ}: Study Day 0 is prohibited by CDISC SDTM IG v3.4`);
    }
    if (pkg.rfstdtc && FULL_ISO_RE.test(r.CMSTDTC)) {
      const expected = computeStudyDay(r.CMSTDTC, pkg.rfstdtc);
      if (r.CMSTDY !== expected) v3.push(`CMSEQ=${r.CMSEQ}: CMSTDY=${r.CMSTDY} expected ${expected}`);
    }
    if (pkg.rfstdtc && FULL_ISO_RE.test(r.CMENDTC)) {
      const expected = computeStudyDay(r.CMENDTC, pkg.rfstdtc);
      if (r.CMENDY !== expected) v3.push(`CMSEQ=${r.CMSEQ}: CMENDY=${r.CMENDY} expected ${expected}`);
    }
  }
  pushRule("SD0003", "ERROR", "試驗日無 Day 0 公式檢核（CMSTDY / CMENDY）", "Study Day No-Day-0 Formula Check", v3);

  // SD0004: Valid ISO-8601 full/partial dates
  const v4: string[] = [];
  for (const r of pkg.cm) {
    if (!r.CMSTDTC || !isValidIsoCalendarDate(r.CMSTDTC)) {
      v4.push(`CMSEQ=${r.CMSEQ}: invalid CMSTDTC="${r.CMSTDTC}"`);
    }
    for (const [col, val] of [
      ["CMENDTC", r.CMENDTC],
      ["CMSTTPT", r.CMSTTPT],
      ["CMENTPT", r.CMENTPT],
    ] as const) {
      if (val && !isValidIsoCalendarDate(val)) v4.push(`CMSEQ=${r.CMSEQ}: invalid ${col}="${val}"`);
    }
  }
  pushRule("SD0004", "ERROR", "ISO-8601 日期格式有效性（含部分日期與實際曆日）", "Valid ISO-8601 Date Strings", v4);

  // SD0005: Chronological order CMENDTC >= CMSTDTC
  const v5: string[] = [];
  for (const r of pkg.cm) {
    if (FULL_ISO_RE.test(r.CMSTDTC) && FULL_ISO_RE.test(r.CMENDTC) && r.CMENDTC < r.CMSTDTC) {
      v5.push(`CMSEQ=${r.CMSEQ}: CMENDTC (${r.CMENDTC}) < CMSTDTC (${r.CMSTDTC})`);
    }
  }
  pushRule("SD0005", "ERROR", "起訖時序檢核（CMENDTC >= CMSTDTC）", "Chronological Order (CMENDTC >= CMSTDTC)", v5);

  // SD0006: CMDOSE/CMDOSU vs CMDOSTXT strict mutual exclusivity
  const v6: string[] = [];
  for (const r of pkg.cm) {
    const hasDose = r.CMDOSE !== "";
    const hasTxt = r.CMDOSTXT.trim() !== "";
    if (hasDose && hasTxt) v6.push(`CMSEQ=${r.CMSEQ}: both CMDOSE and CMDOSTXT populated`);
    if (hasDose && !r.CMDOSU.trim()) v6.push(`CMSEQ=${r.CMSEQ}: CMDOSE populated without CMDOSU`);
    if (!hasDose && r.CMDOSU.trim()) v6.push(`CMSEQ=${r.CMSEQ}: CMDOSU populated without CMDOSE`);
  }
  pushRule("SD0006", "ERROR", "劑量欄位嚴格互斥（CMDOSE+CMDOSU 與 CMDOSTXT）", "CMDOSE/CMDOSU vs CMDOSTXT Mutual Exclusivity", v6);

  // SD0007: CDISC CT Route validation
  const v7: string[] = [];
  for (const r of pkg.cm) {
    if (r.CMROUTE && !ALLOWED_CDISC_ROUTES.has(r.CMROUTE)) {
      v7.push(`CMSEQ=${r.CMSEQ}: non-CT CMROUTE="${r.CMROUTE}"`);
    }
  }
  pushRule("SD0007", "ERROR", "給藥途徑 CDISC CT 檢核（CMROUTE，含 PO ≠ NG）", "CDISC CT Conformance: CMROUTE", v7);

  // SD0008: CDISC CT Unit & Frequency validation
  const v8: string[] = [];
  for (const r of pkg.cm) {
    if (r.CMDOSU && !ALLOWED_CDISC_UNITS.has(r.CMDOSU)) {
      v8.push(`CMSEQ=${r.CMSEQ}: non-CT CMDOSU="${r.CMDOSU}"`);
    }
    if (r.CMDOSFRQ && !ALLOWED_CDISC_FREQS.has(r.CMDOSFRQ)) {
      v8.push(`CMSEQ=${r.CMSEQ}: non-CT CMDOSFRQ="${r.CMDOSFRQ}"`);
    }
  }
  pushRule("SD0008", "ERROR", "劑量單位與頻次 CDISC CT 檢核（CMDOSU / CMDOSFRQ）", "CDISC CT Conformance: CMDOSU & CMDOSFRQ", v8);

  // SD0009: Ongoing endpoint pairing (CMENRTPT / CMENTPT vs CMENDTC)
  const v9: string[] = [];
  for (const r of pkg.cm) {
    if (r.CMENRTPT === "ONGOING") {
      if (r.CMENDTC !== "") v9.push(`CMSEQ=${r.CMSEQ}: CMENRTPT=ONGOING must have blank CMENDTC`);
      if (!r.CMENTPT) v9.push(`CMSEQ=${r.CMSEQ}: CMENRTPT=ONGOING requires CMENTPT reference date`);
    } else if (r.CMENRTPT !== "" || r.CMENTPT !== "") {
      v9.push(`CMSEQ=${r.CMSEQ}: invalid CMENRTPT/CMENTPT pairing (${r.CMENRTPT}/${r.CMENTPT})`);
    }
  }
  pushRule("SD0009", "ERROR", "持續用藥配對檢核（CMENRTPT=ONGOING 與 CMENTPT）", "Ongoing Endpoint Pairing (CMENRTPT/CMENTPT)", v9);

  // SD0010: Prior start reference timing pairing (CMSTRTPT / CMSTTPT)
  const v10: string[] = [];
  for (const r of pkg.cm) {
    const hasStrt = r.CMSTRTPT !== "";
    const hasSttp = r.CMSTTPT !== "";
    if (hasStrt !== hasSttp) {
      v10.push(`CMSEQ=${r.CMSEQ}: CMSTRTPT and CMSTTPT must both be populated or both blank`);
    } else if (hasStrt && !["BEFORE", "COINCIDENT", "AFTER"].includes(r.CMSTRTPT)) {
      v10.push(`CMSEQ=${r.CMSEQ}: non-CT CMSTRTPT="${r.CMSTRTPT}"`);
    }
  }
  pushRule("SD0010", "ERROR", "既有併用藥參考時點配對（CMSTRTPT / CMSTTPT）", "Prior Start Reference Pairing (CMSTRTPT/CMSTTPT)", v10);

  // SD0011: SUPPCM referential integrity & QNAM conformance
  const v11: string[] = [];
  for (const s of pkg.suppcm) {
    if (s.RDOMAIN !== "CM" || s.IDVAR !== "CMSEQ" || !cmSeqSet.has(Number(s.IDVARVAL))) {
      v11.push(`SUPPCM(${s.QNAM}): orphan IDVARVAL=${s.IDVARVAL}`);
    }
    if (!QNAM_RE.test(s.QNAM)) v11.push(`SUPPCM: invalid QNAM="${s.QNAM}" (>8 chars or non-alnum)`);
    if (s.QLABEL.length > 40) v11.push(`SUPPCM(${s.QNAM}): QLABEL exceeds 40 chars`);
    if (!s.QVAL.trim()) v11.push(`SUPPCM(${s.QNAM}): blank QVAL not permitted in SUPPQUAL`);
  }
  pushRule("SD0011", "ERROR", "SUPPCM 參照完整性與標準 QNAM 規範（≤8 字元）", "SUPPCM Referential Integrity & QNAM Rules", v11);

  // SD0012: RELREC record-level conformance (RELTYPE="" per SDTM IG v3.4 §8.2)
  const v12: string[] = [];
  const relidCounts = new Map<string, number>();
  for (const rr of pkg.relrec) {
    if (rr.RELTYPE !== "") {
      v12.push(`RELREC(${rr.RELID}): record-level RELREC must have RELTYPE="" (got "${rr.RELTYPE}")`);
    }
    if (!rr.RELID.trim()) v12.push(`RELREC(${rr.RDOMAIN}=${rr.IDVARVAL}): missing RELID`);
    if (rr.RDOMAIN === "CM" && !cmSeqSet.has(Number(rr.IDVARVAL))) {
      v12.push(`RELREC(${rr.RELID}): orphan CMSEQ=${rr.IDVARVAL}`);
    }
    relidCounts.set(rr.RELID, (relidCounts.get(rr.RELID) || 0) + 1);
  }
  for (const [relid, count] of relidCounts.entries()) {
    if (count < 2) v12.push(`RELREC(${relid}): link group has only ${count} record(s); requires >=2`);
  }
  pushRule("SD0012", "ERROR", "RELREC 關聯完整性與 RELTYPE=\"\" 規範", "RELREC Record-Level Conformance (RELTYPE=\"\")", v12);

  const passedCount = rules.filter((r) => r.passed).length;
  const errorCount = rules.filter((r) => !r.passed && r.severity === "ERROR").length;
  const warningCount = rules.filter((r) => !r.passed && r.severity === "WARNING").length;

  return {
    totalRules: rules.length,
    passedCount,
    errorCount,
    warningCount,
    allPassed: passedCount === rules.length,
    rules,
  };
}
