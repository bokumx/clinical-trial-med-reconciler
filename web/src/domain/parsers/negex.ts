/**
 * Bilingual NegEx v2 clinical negation scrubber compiled directly from
 * shared/terminology/lexicon_and_ct.v1.json (SSOT).
 *
 * - Protects clinical pseudo-negations ('無效', '無改善', '無法入睡', 'no improvement', etc.)
 * - Terminates negation scope strictly at punctuation, vitals, or contrastive conjunctions
 */

import lexiconData from "@shared/terminology/lexicon_and_ct.v1.json";

const cfg = lexiconData.negex_v2;

const PSEUDO_RULES = cfg.pseudo_negations.map((item) => ({
  regex: new RegExp(item.pattern, "gi"),
  token: item.token,
  restoreRe: new RegExp(item.token, "g"),
  restore: item.restore,
}));

const POSTFIX_PREFIX_RES = cfg.postfix_prefix_patterns.map((pat) => new RegExp(pat, "gi"));

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const enTriggerAlt = cfg.en_triggers
  .map((t) => `\\b${escapeRegexLiteral(t)}\\b`)
  .join("|");

const enTerminatorAlt = cfg.en_terminators
  .map((t) => (/^[a-z]+$/i.test(t) ? `${t}\\b` : t))
  .join("|");

const EN_NEGEX_RE = new RegExp(
  `(?:${enTriggerAlt})(?:(?:\\s+|,\\s*)(?!${enTerminatorAlt})[^.;\\n，。；、\\s]+){1,${cfg.en_max_scope_tokens}}`,
  "gi"
);

const zhTriggerAlt = cfg.zh_triggers.map(escapeRegexLiteral).join("|");
const zhTerminatorAlt = cfg.zh_terminators.join("|");

const ZH_NEGEX_RE = new RegExp(
  `(?:${zhTriggerAlt})(?:${escapeRegexLiteral(cfg.zh_optional_modifier)})?(?:(?!${zhTerminatorAlt}).){1,${cfg.zh_max_scope_chars}}`,
  "gi"
);

export function scrubNegatedClauses(text: string): string {
  let out = text || "";

  for (const rule of PSEUDO_RULES) {
    out = out.replace(rule.regex, ` ${rule.token} `);
  }

  for (const re of POSTFIX_PREFIX_RES) {
    out = out.replace(re, " ");
  }

  out = out.replace(EN_NEGEX_RE, " ");
  out = out.replace(ZH_NEGEX_RE, " ");

  for (const rule of PSEUDO_RULES) {
    out = out.replace(rule.restoreRe, rule.restore);
  }

  return out.replace(/\s+/g, " ").trim();
}
