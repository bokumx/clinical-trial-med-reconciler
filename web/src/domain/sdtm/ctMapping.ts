/**
 * CDISC SDTM IG v3.4 Controlled Terminology (CMROUTE, CMDOSU, CMDOSFRQ, CMINDC) helpers.
 * Loaded directly from shared/terminology/lexicon_and_ct.v1.json (SSOT).
 */

import lexiconData from "@shared/terminology/lexicon_and_ct.v1.json";

const CDISC_ROUTE_CT: Record<string, string> = lexiconData.route.cdisc_route_ct;
const CDISC_UNIT_CT_MAP: Record<string, string> = lexiconData.dose_unit.unit_ct_map;
const CDISC_UNIT_CT_ALLOWED = new Set<string>(lexiconData.dose_unit.cdisc_unit_ct_allowed);
const CDISC_FREQ_CT: Record<string, string> = lexiconData.frequency.cdisc_freq_ct;

export const ALLOWED_CDISC_ROUTES: ReadonlySet<string> = new Set<string>(Object.values(CDISC_ROUTE_CT));
export const ALLOWED_CDISC_UNITS: ReadonlySet<string> = CDISC_UNIT_CT_ALLOWED;
export const ALLOWED_CDISC_FREQS: ReadonlySet<string> = new Set<string>(Object.values(CDISC_FREQ_CT));

/** Map raw route to CDISC SDTM CMROUTE CT (PO -> ORAL, NG -> NASOGASTRIC). */
export function toCdiscRoute(route: string): string {
  const up = (route || "").trim().toUpperCase();
  if (!up) return "";
  return CDISC_ROUTE_CT[up] || up;
}

/**
 * Strict CDISC CT C71620 (UNIT) normalization for SDTM IG v3.4 CMDOSE / CMDOSTXT mutual exclusivity.
 * Non-CT dosage forms ('tab', 'cap', '顆', 'mg/100ml') return '' so SDTM exports CMDOSTXT only.
 */
export function normalizeCdiscUnit(unit: string): string {
  const low = (unit || "").trim().toLowerCase();
  if (!low) return "";
  const mapped = CDISC_UNIT_CT_MAP[low] || "";
  return mapped && CDISC_UNIT_CT_ALLOWED.has(mapped) ? mapped : "";
}

/** Map parsed frequency code to CDISC SDTM CMDOSFRQ CT. */
export function toCdiscFreqCode(freqCode: string, isPrn: boolean, isStat: boolean): string {
  if (isStat || freqCode === "STAT") return "ONCE";
  const up = (freqCode || "").trim().toUpperCase();
  if (up && up !== "UNKNOWN") {
    return CDISC_FREQ_CT[up] || up;
  }
  return isPrn ? "PRN" : "";
}

/** Remove workflow/placeholder tags before writing CMINDC into SDTM exports. */
export function sanitizeCmindcForExport(indication: string): string {
  const s = (indication || "").trim();
  if (/待補病歷適應症|Indication Not Documented|Unspecified — Review Chart|Negated \/ Unspecified/i.test(s)) {
    return "";
  }
  return s.replace(/\s*\((?:MH|AE)\)\s*$/i, "").trim();
}
