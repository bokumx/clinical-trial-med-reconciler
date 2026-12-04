/**
 * Cross-language terminology lexicon, formal PO != NG route grouping,
 * and Taiwan OTC / unmapped fixed-dose combination guardrails.
 * Loaded directly from shared/terminology/lexicon_and_ct.v1.json (SSOT).
 */

import lexiconData from "@shared/terminology/lexicon_and_ct.v1.json";

export const LEXICON_CT = lexiconData;

export const FREQ_TO_DAILY: Record<string, number> = lexiconData.frequency.freq_to_daily;
export const CANON_FREQ_GROUP: Record<string, string> = lexiconData.frequency.canon_freq_group;
export const FREQ_CODE_COLLAPSE: Record<string, string> = lexiconData.frequency.code_collapse_map;
export const DOSAGE_FORM_UNIT_MAP: Record<string, string> = lexiconData.dose_unit.dosage_form_unit_map;

export const INPATIENT_SETTINGS = new Set<string>(lexiconData.care_settings.inpatient_settings);
export const SETTING_PRIORITY: Record<string, number> = lexiconData.care_settings.setting_priority;

export const OPHTHALMIC_ROUTES = new Set<string>(lexiconData.route.ophthalmic_routes);
export const TOPICAL_ROUTES = new Set<string>(lexiconData.route.topical_routes);
export const SYSTEMIC_ROUTES = new Set<string>(lexiconData.route.systemic_routes);

const ROUTE_ALIAS_TO_GROUP = new Map<string, string>();
for (const [group, aliases] of Object.entries(lexiconData.route.route_groups)) {
  for (const alias of aliases) {
    ROUTE_ALIAS_TO_GROUP.set(alias.trim().toUpperCase(), group);
  }
}

/**
 * Normalize administration route into a canonical regimen comparison group.
 * Formally separates PO (oral) from NG (nasogastric/enteral tube) per lexicon_and_ct.v1.json!
 */
export function normalizeRouteGroup(route: string): string {
  const r = (route || "").trim().toUpperCase();
  if (!r) return "";
  return ROUTE_ALIAS_TO_GROUP.get(r) || r;
}

const guard = lexiconData.combo_and_otc_guardrails;

export const NON_DRUG_SLASH_TOKENS = new Set<string>(guard.non_drug_slash_tokens);
export const NON_DRUG_HYPHEN_TOKENS = new Set<string>([
  ...guard.non_drug_slash_tokens,
  ...guard.non_drug_hyphen_extra_tokens,
]);

const UNMAPPED_COMBO_AND_OTC_BRANDS: string[] = [
  ...guard.unmapped_combo_brands,
  ...guard.taiwan_otc_combo_guardrails,
];

export const ADMIXTURE_VEHICLE_RE = new RegExp(guard.admixture_vehicle_pattern, "i");
export const STANDALONE_DILUENT_RE = new RegExp(guard.standalone_diluent_pattern, "i");
export const LARGE_VOLUME_FLUID_RE = new RegExp(guard.large_volume_fluid_pattern, "i");
export const OPHTHALMIC_OTIC_RE = new RegExp(guard.ophthalmic_otic_pattern, "i");
export const TOPICAL_FORM_RE = new RegExp(guard.topical_form_pattern, "i");

/**
 * Detect unmapped fixed-dose prescription combos AND Taiwan multi-ingredient OTC cold/pain products
 * while NEVER blocking solo Hydrochlorothiazide / HCTZ / Dichlotride!
 */
export function isUnmappedCombinationDrug(lowerName: string): boolean {
  for (const brand of UNMAPPED_COMBO_AND_OTC_BRANDS) {
    if (/^[\x00-\x7F]+$/.test(brand)) {
      const esc = brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`, "i").test(lowerName)) return true;
    } else if (lowerName.includes(brand)) {
      return true;
    }
  }
  if (/(?<![a-z])co-[a-z]{3,}/i.test(lowerName)) {
    return true;
  }

  // HCT/HCTZ combo ONLY when co-occurring with another active drug token (never block solo HCTZ!)
  if (/\b(?:hct|hctz|hydrochlorothiazide)\b/i.test(lowerName)) {
    const words = lowerName.match(/[a-z]{3,}/g) || [];
    const others = words.filter(
      (tok) =>
        !NON_DRUG_HYPHEN_TOKENS.has(tok) &&
        tok !== "hct" &&
        tok !== "hctz" &&
        tok !== "hydrochlorothiazide" &&
        tok !== "dichlotride"
    );
    if (others.length > 0) return true;
  }

  // Strip inline strengths (e.g., 'Oxycodone 5mg / Acetaminophen 325mg') before slash/plus check
  const cleaned = lowerName.replace(ADMIXTURE_VEHICLE_RE, "");
  const cleanedNoDose = cleaned
    .replace(/\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b/gi, " ")
    .replace(/\s+/g, " ");

  const reSlash = /([a-z]{3,})\s*(?:\/|\+)\s*([a-z]{3,})/g;
  let m: RegExpExecArray | null;
  while ((m = reSlash.exec(cleanedNoDose)) !== null) {
    if (!NON_DRUG_SLASH_TOKENS.has(m[1]) && !NON_DRUG_SLASH_TOKENS.has(m[2])) {
      return true;
    }
  }

  // Hyphenated two-drug combos (e.g., 'Acetaminophen-Hydrocodone', 'Fluticasone-Salmeterol')
  const reHyphen = /(?<![a-z])([a-z]{4,})-([a-z]{4,})(?![a-z])/g;
  while ((m = reHyphen.exec(cleaned)) !== null) {
    if (!NON_DRUG_HYPHEN_TOKENS.has(m[1]) && !NON_DRUG_HYPHEN_TOKENS.has(m[2])) {
      return true;
    }
  }
  return false;
}
