/**
 * Five-field clinical dose parser synchronized with shared/terminology/lexicon_and_ct.v1.json.
 * Preserves origValue/origUnit and isRangeOrCombo for SDTM IG v3.4 CMDOSE/CMDOSTXT compliance.
 */

import { DOSAGE_FORM_UNIT_MAP } from "../terminology";

export interface ParsedDose {
  value: number | null;
  unit: string;
  origValue: number | null;
  origUnit: string;
  isRangeOrCombo: boolean;
}

export function parseDose(doseStr: string): ParsedDose {
  const cleaned = (doseStr || "").trim().replace(/,/g, "");
  if (!cleaned) {
    return { value: null, unit: "", origValue: null, origUnit: "", isRangeOrCombo: false };
  }

  // 1. Dosage-form fraction FIRST — NO trailing \b after CJK/# so '1/2 顆', '1/2 tablets', '1/2#' ALL return 0.5
  const mFrac = cleaned.match(
    /^\s*(\d+)\s*\/\s*(\d+)\s*(tablets?|tabs?|capsules?|caps?|pills?|pcs?|vials?|amps?|#|顆|粒|錠)(?![a-zA-Z])/i
  );
  if (mFrac && parseFloat(mFrac[2]) > 0) {
    const v = Number((parseFloat(mFrac[1]) / parseFloat(mFrac[2])).toFixed(6));
    const rawU = mFrac[3].toLowerCase();
    const u = DOSAGE_FORM_UNIT_MAP[rawU] || rawU;
    return { value: v, unit: u, origValue: v, origUnit: u, isRangeOrCombo: false };
  }

  // 2. Concentration with explicit numeric denominator (e.g., '1 g/100 mL', '250 mg/5 mL')
  const mConc = cleaned.match(
    /((?:\d+(?:\.\d+)?|\.\d+))\s*(mg|mcg|ug|µg|μg|g|gm|iu|meq|mmol)\s*\/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*(ml|l)\b/i
  );
  if (mConc) {
    let val = parseFloat(mConc[1]);
    let numU = mConc[2].toLowerCase();
    const denV = mConc[3];
    const denU = mConc[4].toLowerCase();
    const origV = val;
    const origU = `${numU}/${denV}${denU}`;
    if (numU === "g" || numU === "gm") {
      val = Number((val * 1000).toFixed(6));
      numU = "mg";
    } else if (numU === "mcg" || numU === "ug" || numU === "µg" || numU === "μg") {
      val = Number((val / 1000).toFixed(6));
      numU = "mg";
    }
    return { value: val, unit: `${numU}/${denV}${denU}`, origValue: origV, origUnit: origU, isRangeOrCombo: false };
  }

  let val: number | null = null;
  let unit = "";
  let isRangeOrCombo = false;

  // 3. Range dose (supports '5-10 mg', '5–10 mg', '5～10 mg', '5 mg - 10 mg', '5 to 10 mg')
  const mRange = cleaned.match(
    /((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?(?:[-~–—～]|\bto\b)\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:\/[a-zA-Z]+)?)?/i
  );
  if (mRange) {
    val = parseFloat(mRange[2]);
    unit = (mRange[3] || "").toLowerCase();
    isRangeOrCombo = true;
  } else {
    // 4. Combo dose (supports '500/125 mg' AND '875 mg/125 mg')
    const mCombo = cleaned.match(
      /((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?\/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+)/
    );
    if (mCombo) {
      val = parseFloat(mCombo[1]);
      unit = mCombo[3].toLowerCase();
      isRangeOrCombo = true;
    } else {
      const m = cleaned.match(/((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:\/[a-zA-Z]+)?)?/);
      if (!m) {
        return {
          value: null,
          unit: cleaned.toLowerCase(),
          origValue: null,
          origUnit: cleaned.toLowerCase(),
          isRangeOrCombo: false,
        };
      }
      val = parseFloat(m[1]);
      unit = (m[2] || "").toLowerCase();
      if (unit === "to") unit = "";
    }
  }

  const origValue = val;
  const origUnit = unit;
  if (unit === "g" || unit === "gm" || unit === "gram" || unit === "grams") {
    return { value: Number((val * 1000).toFixed(6)), unit: "mg", origValue, origUnit: "g", isRangeOrCombo };
  }
  if (unit === "mcg" || unit === "ug" || unit === "µg" || unit === "μg") {
    return { value: Number((val / 1000).toFixed(6)), unit: "mg", origValue, origUnit: "ug", isRangeOrCombo };
  }
  return { value: val, unit, origValue, origUnit, isRangeOrCombo };
}
