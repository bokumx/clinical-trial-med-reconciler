/**
 * Three-phase safety-precedence drug standardizer (WHO ATC + RxNorm RxCUI + CDISC CMDECOD).
 * Loads directly from shared/terminology/drug_catalog.v1.json (77 active + 2 exclusions).
 */

import drugCatalogDoc from "@shared/terminology/drug_catalog.v1.json";
import { DrugCatalogEntry } from "../types";
import {
  ADMIXTURE_VEHICLE_RE,
  LARGE_VOLUME_FLUID_RE,
  OPHTHALMIC_OTIC_RE,
  OPHTHALMIC_ROUTES,
  STANDALONE_DILUENT_RE,
  SYSTEMIC_ROUTES,
  TOPICAL_FORM_RE,
  TOPICAL_ROUTES,
  isUnmappedCombinationDrug,
} from "./lexicon";

export const DRUG_CATALOG = drugCatalogDoc.entries as DrugCatalogEntry[];

interface CompiledAlias {
  alias: string;
  regex: RegExp | null;
  entry: DrugCatalogEntry;
}

function compileAliasTier(entries: DrugCatalogEntry[]): CompiledAlias[] {
  const list: CompiledAlias[] = [];
  for (const entry of entries) {
    for (const alias of entry.aliases) {
      const low = alias.toLowerCase();
      const isAscii = /^[\x00-\x7F]+$/.test(low);
      const escaped = low.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      list.push({
        alias: low,
        // Guard 'asa' so '5-ASA' / '4-ASA' (Mesalamine) NEVER miscodes as ASPIRIN
        regex: isAscii
          ? low === "asa"
            ? /(?<![a-z0-9-])asa(?![a-z0-9])/i
            : new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i")
          : null,
        entry,
      });
    }
  }
  list.sort((a, b) => b.alias.length - a.alias.length);
  return list;
}

const COMBO_ALIASES = compileAliasTier(
  DRUG_CATALOG.filter((e) => !e.is_non_conmed && e.cmdecod.includes(" / "))
);
const ACTIVE_SINGLE_ALIASES = compileAliasTier(
  DRUG_CATALOG.filter((e) => !e.is_non_conmed && !e.cmdecod.includes(" / "))
);
const NON_CONMED_ALIASES = compileAliasTier(
  DRUG_CATALOG.filter((e) => Boolean(e.is_non_conmed))
);

function matchAliasTier(
  lower: string,
  tier: CompiledAlias[]
): { alias: string; entry: DrugCatalogEntry } | null {
  for (const item of tier) {
    const matched = item.regex ? item.regex.test(lower) : lower.includes(item.alias);
    if (matched) return { alias: item.alias, entry: item.entry };
  }
  return null;
}

export interface StandardizedDrugResult {
  cmtrt: string;
  cmdecod: string;
  atc_code: string;
  rxcui: string | null;
  atc_class: string;
  atc_class_zh: string;
  matched_alias: string | null;
  default_indication: string;
  is_mapped: boolean;
  is_non_conmed: boolean;
}

export function standardizeDrug(rawName: string, route = ""): StandardizedDrugResult {
  const clean = (rawName || "").trim();
  const lower = clean.toLowerCase();
  const routeUpper = (route || "").trim().toUpperCase();

  const buildHit = (alias: string, entry: DrugCatalogEntry): StandardizedDrugResult => {
    let atcCode = entry.atc_code;
    let atcClass = entry.atc_class;
    let atcClassZh = entry.atc_class_zh;
    const overrides = entry.route_atc_overrides;

    if (overrides?.ophthalmic_otic) {
      const isOphthRoute = OPHTHALMIC_ROUTES.has(routeUpper);
      const isOphthName =
        OPHTHALMIC_OTIC_RE.test(lower) && !lower.includes("oral") && !SYSTEMIC_ROUTES.has(routeUpper);
      if (isOphthRoute || isOphthName) {
        atcCode = overrides.ophthalmic_otic.atc_code;
        atcClass = overrides.ophthalmic_otic.atc_class;
        atcClassZh = overrides.ophthalmic_otic.atc_class_zh;
      }
    }

    if (overrides?.topical) {
      const isTopRoute = TOPICAL_ROUTES.has(routeUpper);
      const isTopName = TOPICAL_FORM_RE.test(lower) && !SYSTEMIC_ROUTES.has(routeUpper);
      if (isTopRoute || isTopName) {
        atcCode = overrides.topical.atc_code;
        atcClass = overrides.topical.atc_class;
        atcClassZh = overrides.topical.atc_class_zh;
      }
    }

    return {
      cmtrt: clean,
      cmdecod: entry.cmdecod,
      atc_code: atcCode,
      rxcui: entry.rxcui ?? null,
      atc_class: atcClass,
      atc_class_zh: atcClassZh,
      matched_alias: alias,
      default_indication: entry.default_indication,
      is_mapped: true,
      is_non_conmed: Boolean(entry.is_non_conmed),
    };
  };

  // Phase 1: Dedicated multi-ingredient combo entries (raw AND strength-stripped form)
  let comboHit = matchAliasTier(lower, COMBO_ALIASES);
  if (!comboHit && (lower.includes("/") || lower.includes("+"))) {
    const strippedForCombo = lower
      .replace(/\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b/gi, " ")
      .replace(/\s+/g, " ");
    comboHit = matchAliasTier(strippedForCombo, COMBO_ALIASES);
  }
  if (comboHit) return buildHit(comboHit.alias, comboHit.entry);

  // Phase 1.5: Unmapped fixed-dose & Taiwan OTC combo guard
  const isUnmappedCombo = isUnmappedCombinationDrug(lower);

  // Phase 2: Active single-ingredient catalog entries (BEFORE flush/diluent so IV admixtures survive!)
  if (!isUnmappedCombo) {
    const activeHit = matchAliasTier(lower, ACTIVE_SINGLE_ALIASES);
    if (activeHit) return buildHit(activeHit.alias, activeHit.entry);
  }

  // Phase 3: Non-ConMed exclusions (Study IP always; saline ONLY if standalone small flush/diluent)
  const nonCmHit = matchAliasTier(lower, NON_CONMED_ALIASES);
  if (nonCmHit) {
    if (nonCmHit.entry.atc_code === "STUDY-IP") {
      return buildHit(nonCmHit.alias, nonCmHit.entry);
    }
    if (
      !ADMIXTURE_VEHICLE_RE.test(lower) &&
      STANDALONE_DILUENT_RE.test(lower) &&
      !LARGE_VOLUME_FLUID_RE.test(lower)
    ) {
      return buildHit(nonCmHit.alias, nonCmHit.entry);
    }
  }

  // Phase 4: Clean fallback normalization (strip strength + dosage form words + dangling punctuation)
  const stripped = clean
    .replace(
      /(?<![a-z0-9])(?:\d+(?:\.\d+)?|\.\d+)(?:\/(?:\d+(?:\.\d+)?|\.\d+))?\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)(?![a-z0-9])/gi,
      ""
    )
    .replace(
      /(?<![a-z0-9])(?:tab|tabs|tablet|tablets|cap|caps|capsule|capsules|amp|ampoule|vial|inj|injection|syrup|susp|suspension|soln|solution|oral|ivpb|iv|po|f\.c\.|f\.c|fc|s\.r\.|s\.r|sr|x\.r\.|x\.r|xr|e\.r\.|e\.r|er)(?![a-z0-9])/gi,
      ""
    )
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[ .\-/()]+|[ .\-/()]+$/g, "");

  return {
    cmtrt: clean,
    cmdecod: (stripped || clean).toUpperCase(),
    atc_code: "UNMAPPED",
    rxcui: null,
    atc_class: isUnmappedCombo
      ? "Unmapped Combination Product (Manual WHO Drug Coding Required)"
      : "Unmapped Formulary Item (Requires Manual WHO Drug Coding)",
    atc_class_zh: isUnmappedCombo
      ? "未收錄複方藥品（需人工拆分／WHO Drug 編碼）"
      : "未收錄院內品項（需人工 WHO Drug 編碼）",
    matched_alias: null,
    default_indication: "Unspecified — Review Chart",
    is_mapped: false,
    is_non_conmed: false,
  };
}
