/**
 * Bilingual dosing frequency parser synchronized with shared/terminology/lexicon_and_ct.v1.json.
 * Guards chronic prose ('ONCE DAILY', 'ONCE WEEKLY', 'TWICE DAILY') and 'STAT THEN Q8H' from STAT truncation.
 */

import { FREQ_CODE_COLLAPSE, FREQ_TO_DAILY } from "../terminology";

export interface ParsedFrequency {
  base_code: string;
  daily_multiplier: number | null;
  is_prn: boolean;
  is_stat: boolean;
}

export function parseFrequency(freqStr: string): ParsedFrequency {
  const raw = (freqStr || "").trim().toUpperCase();
  const is_prn = raw.includes("PRN") || raw.includes("必要") || raw.includes("AS NEEDED");

  let base_code = "UNKNOWN";
  let daily_multiplier: number | null = null;
  let isChronicPhrase = false;

  // 1. Explicit multi-word / bilingual standing frequencies FIRST
  if (
    /\b(?:ONCE\s+(?:A\s+)?DAY|ONCE\s+DAILY|1X\s*\/\s*D(?:AY)?|1X\s+DAILY)\b/.test(raw) ||
    raw.includes("每日一次") ||
    raw.includes("一天一次")
  ) {
    base_code = "QD";
    daily_multiplier = 1;
    isChronicPhrase = true;
  } else if (
    /\b(?:ONCE\s+(?:A\s+)?WEEK|ONCE\s+WEEKLY|1X\s*\/\s*W(?:K|EEK)?|1X\s+WEEKLY)\b/.test(raw) ||
    raw.includes("每週一次")
  ) {
    base_code = "QW";
    daily_multiplier = Number((1 / 7).toFixed(4));
    isChronicPhrase = true;
  } else if (
    /\b(?:TWICE\s+(?:A\s+)?DAY|TWICE\s+DAILY|2X\s*\/\s*D(?:AY)?|2X\s+DAILY)\b/.test(raw) ||
    raw.includes("每日兩次") ||
    raw.includes("每日二次") ||
    raw.includes("一天兩次")
  ) {
    base_code = "BID";
    daily_multiplier = 2;
    isChronicPhrase = true;
  } else if (
    /\b(?:THREE\s+TIMES\s+(?:A\s+)?DAY|THREE\s+TIMES\s+DAILY|3X\s*\/\s*D(?:AY)?|3X\s+DAILY)\b/.test(raw) ||
    raw.includes("每日三次") ||
    raw.includes("一天三次")
  ) {
    base_code = "TID";
    daily_multiplier = 3;
    isChronicPhrase = true;
  } else if (
    /\b(?:FOUR\s+TIMES\s+(?:A\s+)?DAY|FOUR\s+TIMES\s+DAILY|4X\s*\/\s*D(?:AY)?|4X\s+DAILY)\b/.test(raw) ||
    raw.includes("每日四次") ||
    raw.includes("一天四次")
  ) {
    base_code = "QID";
    daily_multiplier = 4;
    isChronicPhrase = true;
  } else if (raw.includes("每週一三五") || /(?<![A-Z0-9])M-W-F(?![A-Z0-9])/.test(raw)) {
    base_code = "TIW";
    daily_multiplier = Number((3 / 7).toFixed(4));
    isChronicPhrase = true;
  } else if (raw.includes("EVERY OTHER DAY")) {
    base_code = "QOD";
    daily_multiplier = 0.5;
    isChronicPhrase = true;
  } else {
    // Check explicit Q\d+H FIRST so '1 DROP OD Q4H' maps to Q4H (6/d), not OD (1/d)
    const mQh = raw.match(/(?<![A-Z0-9])Q(\d+)(?:-\d+)?H(?![A-Z0-9])/);
    if (mQh) {
      const hrs = Math.max(parseInt(mQh[1], 10), 1);
      base_code = `Q${hrs}H`;
      daily_multiplier = Number((24 / hrs).toFixed(4));
    } else {
      for (const [code, mult] of Object.entries(FREQ_TO_DAILY)) {
        if (code === "STAT" || code === "ST" || code === "ONCE" || code === "NOW") continue;
        const esc = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`(?<![A-Z0-9])${esc}(?![A-Z0-9])`).test(raw)) {
          base_code = FREQ_CODE_COLLAPSE[code] || code;
          daily_multiplier = mult;
          break;
        }
      }
    }
  }

  // 2. STAT detection ONLY when NOT a chronic standing phrase and NOT 'STAT THEN Q8H' / '1ST DOSE STAT'
  const hasStandingSchedule =
    base_code !== "UNKNOWN" &&
    (isChronicPhrase ||
      /\b(?:THEN|FOLLOWED\s+BY|1ST\s+DOSE|FIRST\s+DOSE|LOADING)\b/.test(raw) ||
      /\bX1\s*DAY\b/.test(raw));
  const is_stat =
    !hasStandingSchedule &&
    (/(?<![A-Z0-9])(STAT|ST|ONCE|NOW|X1|1X)(?![A-Z0-9])/.test(raw) ||
      raw.includes("單次") ||
      raw.includes("立即"));

  if (is_stat) {
    base_code = "STAT";
    daily_multiplier = 1;
  } else if (is_prn && base_code === "UNKNOWN") {
    base_code = "PRN";
    daily_multiplier = null;
  }

  return { base_code, daily_multiplier, is_prn, is_stat };
}
