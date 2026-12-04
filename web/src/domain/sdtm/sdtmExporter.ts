/**
 * CDISC SDTM IG v3.4 Package Builder & Serializers:
 * - Full 26-column CM with strict no-Day-0 study day formula (CMSTDY/CMENDY)
 * - SUPPCM with 7 standard QNAMs
 * - RELREC with record-level RELTYPE=""
 * - CSV serializers (RFC 4180 + formula injection neutralization)
 * - CDISC Dataset-JSON v1.1 serializer
 */

import { parseDose, parseFrequency } from "../parsers";
import { standardizeDrug } from "../terminology";
import { normalizeCdiscUnit, sanitizeCmindcForExport, toCdiscFreqCode, toCdiscRoute } from "./ctMapping";
import {
  RELREC_COLUMNS,
  RelrecRow,
  SDTM_CM_COLUMNS,
  SUPPCM_COLUMNS,
  SUPPCM_QNAM_SPECS,
  SdtmCmInputRow,
  SdtmCmRow,
  SdtmPackage,
  SuppcmRow,
} from "./sdtmTypes";

const FULL_ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseUtcEpochMs(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * CDISC SDTM IG v3.4 §4.4.4 Study Day calculation (strictly NO Study Day 0):
 * - If date >= RFSTDTC: (date - RFSTDTC) + 1
 * - If date <  RFSTDTC: (date - RFSTDTC)
 * - Partial or missing ISO dates return "".
 */
export function computeStudyDay(isoDate: string, rfstdtc: string): number | "" {
  if (!FULL_ISO_DATE_RE.test(isoDate) || !FULL_ISO_DATE_RE.test(rfstdtc)) return "";
  const diffDays = Math.round((parseUtcEpochMs(isoDate) - parseUtcEpochMs(rfstdtc)) / 86400000);
  return diffDays >= 0 ? diffDays + 1 : diffDays;
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const raw = val === null || val === undefined ? "" : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function deriveEpoch(row: SdtmCmInputRow, rfstdtc: string): string {
  if (!FULL_ISO_DATE_RE.test(rfstdtc)) return "";
  if (row.finalOngoing === "Y") return "TREATMENT";
  if (FULL_ISO_DATE_RE.test(row.finalStart) && row.finalStart >= rfstdtc) return "TREATMENT";
  if (FULL_ISO_DATE_RE.test(row.finalEnd) && row.finalEnd < rfstdtc) return "SCREENING";
  if (row.prior_to_trial_day1) return "TREATMENT";
  return "TREATMENT";
}

function deriveCmcat(row: SdtmCmInputRow): string {
  if (row.finalLinkage === "PROPHYLAXIS") return "PROPHYLAXIS / PRE-MEDICATION";
  if (row.prior_to_trial_day1) return "PRIOR CONCOMITANT MEDICATION";
  return "CONCOMITANT MEDICATION";
}

export function buildSdtmPackage(params: {
  studyId: string;
  usubjid: string;
  rfstdtc: string;
  rows: SdtmCmInputRow[];
  extraIsoDates?: string[];
}): SdtmPackage {
  const studyId = (params.studyId || "STUDY-DEMO").trim();
  const usubjid = (params.usubjid || "SUBJ-001").trim();
  const rfstdtc = FULL_ISO_DATE_RE.test(params.rfstdtc || "") ? params.rfstdtc : "";

  const candidateDates = [
    ...(params.extraIsoDates || []),
    ...params.rows.flatMap((r) => [r.finalStart, r.finalEnd]),
    rfstdtc,
  ].filter((d) => FULL_ISO_DATE_RE.test(d));
  const clinicalCutoff =
    candidateDates.length > 0 ? candidateDates.sort()[candidateDates.length - 1] : rfstdtc || "2026-01-01";

  const cm: SdtmCmRow[] = [];
  const suppcm: SuppcmRow[] = [];
  const relrec: RelrecRow[] = [];
  let aeLinkSeq = 0;
  let mhLinkSeq = 0;

  params.rows.forEach((r, idx) => {
    const cmseq = idx + 1;
    const pd = parseDose(r.finalDose);
    const pf = parseFrequency(r.finalFreq);
    const ctUnit = !pd.isRangeOrCombo ? normalizeCdiscUnit(pd.origUnit) : "";
    const hasNumericCt = Boolean(!pd.isRangeOrCombo && pd.origValue !== null && ctUnit);
    const cleanAtc = r.finalAtc && r.finalAtc !== "UNMAPPED" ? r.finalAtc : "";
    const isOngoing = r.finalOngoing === "Y";
    const endDate = isOngoing ? "" : r.finalEnd;
    const isPrior = Boolean(
      rfstdtc &&
        (r.prior_to_trial_day1 || (FULL_ISO_DATE_RE.test(r.finalStart) && r.finalStart < rfstdtc))
    );

    cm.push({
      STUDYID: studyId,
      DOMAIN: "CM",
      USUBJID: usubjid,
      CMSEQ: cmseq,
      CMSPID: r.source_order_ids[0] || r.edc_id,
      CMTRT: r.cmtrt,
      CMDECOD: r.finalCmdecod,
      CMCAT: deriveCmcat(r),
      CMCLAS: r.cmclas,
      CMCLASCD: cleanAtc,
      CMDOSE: hasNumericCt && pd.origValue !== null ? pd.origValue : "",
      CMDOSU: hasNumericCt ? ctUnit : "",
      CMDOSTXT: hasNumericCt ? "" : r.finalDose,
      CMDOSFRQ: toCdiscFreqCode(pf.base_code, pf.is_prn, pf.is_stat),
      CMROUTE: toCdiscRoute(r.finalRoute),
      CMINDC: sanitizeCmindcForExport(r.finalIndication),
      CMSTDTC: r.finalStart,
      CMENDTC: endDate,
      CMSTDY: computeStudyDay(r.finalStart, rfstdtc),
      CMENDY: isOngoing ? "" : computeStudyDay(endDate, rfstdtc),
      CMSTRTPT: isPrior ? "BEFORE" : "",
      CMSTTPT: isPrior ? rfstdtc : "",
      CMENRTPT: isOngoing ? "ONGOING" : "",
      CMENTPT: isOngoing ? clinicalCutoff : "",
      EPOCH: deriveEpoch(r, rfstdtc),
      CMLINK_CAT: r.finalLinkage,
    });

    const resolvedRxcui =
      r.rxcui || standardizeDrug(r.finalCmdecod, r.finalRoute).rxcui || "";
    const qvalMap: Record<string, string> = {
      CMRXCUI: resolvedRxcui,
      CMLINK: r.finalLinkage,
      CMCTCAEG: r.ctcae_grade !== null ? `Grade ${r.ctcae_grade}` : "",
      CMPROHIB: r.is_prohibited ? "Y" : "N",
      CMSAEFL: r.sae_hospitalization_alert ? "Y" : "N",
      CMLEFTOV: String(Math.max(0, r.leftover_days || 0)),
      CMSRCORD: r.source_order_ids.join(";"),
    };

    for (const spec of SUPPCM_QNAM_SPECS) {
      const qval = (qvalMap[spec.qnam] || "").trim();
      if (!qval) continue;
      suppcm.push({
        STUDYID: studyId,
        RDOMAIN: "CM",
        USUBJID: usubjid,
        IDVAR: "CMSEQ",
        IDVARVAL: String(cmseq),
        QNAM: spec.qnam,
        QLABEL: spec.qlabel,
        QVAL: qval,
        QORIG: spec.qorig,
        QEVAL: spec.qeval,
      });
    }

    if (r.finalLinkage === "AE" || r.finalLinkage === "MH") {
      const targetDomain = r.finalLinkage as "AE" | "MH";
      const targetSeq = targetDomain === "AE" ? ++aeLinkSeq : ++mhLinkSeq;
      const relid = `CM-${targetDomain}-${targetSeq}`;
      relrec.push(
        {
          STUDYID: studyId,
          RDOMAIN: "CM",
          USUBJID: usubjid,
          IDVAR: "CMSEQ",
          IDVARVAL: String(cmseq),
          RELTYPE: "",
          RELID: relid,
        },
        {
          STUDYID: studyId,
          RDOMAIN: targetDomain,
          USUBJID: usubjid,
          IDVAR: targetDomain === "AE" ? "AESEQ" : "MHSEQ",
          IDVARVAL: String(targetSeq),
          RELTYPE: "",
          RELID: relid,
        }
      );
    }
  });

  return { studyId, usubjid, rfstdtc, clinicalCutoff, cm, suppcm, relrec };
}

export function serializeCmCsv(pkg: SdtmPackage): string {
  const header = SDTM_CM_COLUMNS.join(",");
  const lines = pkg.cm.map((row) =>
    SDTM_CM_COLUMNS.map((col) => {
      const v = row[col];
      return typeof v === "number" ? String(v) : escapeCsvCell(v);
    }).join(",")
  );
  return [header, ...lines].join("\n");
}

export function serializeSuppcmCsv(pkg: SdtmPackage): string {
  const header = SUPPCM_COLUMNS.join(",");
  const lines = pkg.suppcm.map((row) => SUPPCM_COLUMNS.map((col) => escapeCsvCell(row[col])).join(","));
  return [header, ...lines].join("\n");
}

export function serializeRelrecCsv(pkg: SdtmPackage): string {
  const header = RELREC_COLUMNS.join(",");
  const lines = pkg.relrec.map((row) => RELREC_COLUMNS.map((col) => escapeCsvCell(row[col])).join(","));
  return [header, ...lines].join("\n");
}

function buildDatasetGroup<T extends object>(
  name: string,
  label: string,
  columns: readonly (keyof T & string)[],
  rows: T[],
  numericCols: ReadonlySet<string>
) {
  return {
    records: rows.length,
    name,
    label,
    columns: columns.map((col) => ({
      itemOID: `IT.${name}.${col}`,
      name: col,
      label: col,
      dataType: numericCols.has(col) ? "integer" : "string",
    })),
    rows: rows.map((row) => columns.map((col) => (row[col] === "" ? null : row[col]))),
  };
}

/** Build a CDISC Dataset-JSON v1.1 compliant package bundling CM, SUPPCM, and RELREC. */
export function buildDatasetJsonV11(pkg: SdtmPackage, createdIso?: string) {
  const timestamp = createdIso || new Date().toISOString();
  const numericCm = new Set(["CMSEQ", "CMDOSE", "CMSTDY", "CMENDY"]);
  return {
    datasetJSONCreationDateTime: timestamp,
    datasetJSONVersion: "1.1.0",
    fileOID: `CONMED.${pkg.studyId}.${pkg.usubjid}`,
    originator: "ConMed-Reconciler (SDTM IG v3.4)",
    sourceSystem: { name: "ConMed-Reconciler", version: "1.0.0" },
    studyOID: pkg.studyId,
    metaDataVersionOID: "MDV.SDTMIG.3.4",
    clinicalData: {
      itemGroupData: {
        "IG.CM": buildDatasetGroup("CM", "Concomitant Medications", SDTM_CM_COLUMNS, pkg.cm, numericCm),
        "IG.SUPPCM": buildDatasetGroup("SUPPCM", "Supplemental Qualifiers for CM", SUPPCM_COLUMNS, pkg.suppcm, new Set()),
        "IG.RELREC": buildDatasetGroup("RELREC", "Related Records", RELREC_COLUMNS, pkg.relrec, new Set()),
      },
    },
  };
}
