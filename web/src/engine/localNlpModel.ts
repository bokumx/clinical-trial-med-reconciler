/**
 * Client-Side Lightweight Bilingual Clinical NLP Small Model Inference with Exact Linear XAI Attribution.
 *
 * Executes the scikit-learn char_wb TF-IDF (2-4 grams) + Multinomial Logistic Regression model
 * trained in ml_pipeline/train_small_nlp_model.py directly in the browser, and computes exact
 * additive log-odds feature attributions (w_i * x_i) for transparent clinical explainability (XAI).
 */

import modelBundleRaw from "../data/nlpModelWeights.json";
import { AnomalyType } from "../domain/types";
import { scrubNegatedClauses } from "../domain/parsers/negex";

export { scrubNegatedClauses };

interface SerializedLinearModel {
  analyzer: string;
  ngram_range: [number, number];
  sublinear_tf: boolean;
  classes: string[];
  vocab: string[];
  idf: number[];
  extra_features: string[];
  coef: number[][];
  intercept: number[];
}

interface NlpModelBundle {
  model_metadata: {
    name: string;
    training_framework: string;
    zero_api_key: boolean;
    indication_cv: Record<string, number>;
    linkage_cv: Record<string, number>;
  };
  indication_model: SerializedLinearModel;
  linkage_model: SerializedLinearModel;
  evidence_keywords: Record<string, string[]>;
}

export interface FeatureAttribution {
  feature: string;
  contribution: number;
}

const bundle = modelBundleRaw as unknown as NlpModelBundle;

function buildVocabMap(vocab: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < vocab.length; i++) {
    map.set(vocab[i], i);
  }
  return map;
}

const IND_VOCAB_MAP = buildVocabMap(bundle.indication_model.vocab);
const LNK_VOCAB_MAP = buildVocabMap(bundle.linkage_model.vocab);

function extractCharWbNgrams(text: string, nMin: number, nMax: number): string[] {
  const tokens: string[] = [];
  const words = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  for (const w of words) {
    const padded = ` ${w} `;
    const L = padded.length;
    for (let n = nMin; n <= nMax; n++) {
      if (L < n) continue;
      for (let i = 0; i <= L - n; i++) {
        tokens.push(padded.slice(i, i + n));
      }
    }
  }
  return tokens;
}

function runLinearModelWithXai(
  model: SerializedLinearModel,
  vocabMap: Map<string, number>,
  text: string,
  extraVals: Array<{ label: string; value: number }>
): {
  label: string;
  confidence: number;
  probs: Record<string, number>;
  topFeatures: FeatureAttribution[];
  intercept: number;
  winningLogit: number;
} {
  const [nMin, nMax] = model.ngram_range;
  const counts = new Map<number, number>();

  for (const ng of extractCharWbNgrams(text, nMin, nMax)) {
    const idx = vocabMap.get(ng);
    if (idx !== undefined) {
      counts.set(idx, (counts.get(idx) || 0) + 1);
    }
  }

  const vec = new Float64Array(model.vocab.length);
  let normSq = 0;
  for (const [idx, c] of counts.entries()) {
    const tf = model.sublinear_tf ? 1 + Math.log(c) : c;
    const val = tf * model.idf[idx];
    vec[idx] = val;
    normSq += val * val;
  }

  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (const idx of counts.keys()) {
      vec[idx] /= norm;
    }
  }

  const numClasses = model.classes.length;
  const logits = new Float64Array(numClasses);
  let maxLogit = -Infinity;

  for (let c = 0; c < numClasses; c++) {
    const row = model.coef[c];
    let dot = model.intercept[c];
    for (const idx of counts.keys()) {
      dot += row[idx] * vec[idx];
    }
    for (let e = 0; e < extraVals.length; e++) {
      dot += row[model.vocab.length + e] * extraVals[e].value;
    }
    logits[c] = dot;
    if (dot > maxLogit) maxLogit = dot;
  }

  let expSum = 0;
  const exps = new Float64Array(numClasses);
  for (let c = 0; c < numClasses; c++) {
    const e = Math.exp(logits[c] - maxLogit);
    exps[c] = e;
    expSum += e;
  }

  let bestIdx = 0;
  const probs: Record<string, number> = {};
  for (let c = 0; c < numClasses; c++) {
    const p = exps[c] / expSum;
    probs[model.classes[c]] = Number(p.toFixed(4));
    if (p > exps[bestIdx] / expSum) bestIdx = c;
  }

  // Exact additive log-odds feature attribution for the winning class
  const bestRow = model.coef[bestIdx];
  const rawContribs: FeatureAttribution[] = [];
  for (const idx of counts.keys()) {
    const contrib = bestRow[idx] * vec[idx];
    const tok = model.vocab[idx].trim();
    if (contrib > 0.02 && tok.length >= 2) {
      rawContribs.push({ feature: tok, contribution: Number(contrib.toFixed(3)) });
    }
  }
  for (let e = 0; e < extraVals.length; e++) {
    if (extraVals[e].value !== 0) {
      const contrib = bestRow[model.vocab.length + e] * extraVals[e].value;
      if (Math.abs(contrib) > 0.02) {
        rawContribs.push({
          feature: extraVals[e].label,
          contribution: Number(contrib.toFixed(3)),
        });
      }
    }
  }

  rawContribs.sort((a, b) => b.contribution - a.contribution);

  // Deduplicate overlapping substring n-grams for cleaner human-readable XAI pills
  const deduped: FeatureAttribution[] = [];
  for (const item of rawContribs) {
    if (deduped.some((d) => d.feature.includes(item.feature) || item.feature.includes(d.feature))) {
      continue;
    }
    deduped.push(item);
    if (deduped.length >= 5) break;
  }

  return {
    label: model.classes[bestIdx],
    confidence: Number((exps[bestIdx] / expSum).toFixed(3)),
    probs,
    topFeatures: deduped,
    intercept: Number(model.intercept[bestIdx].toFixed(2)),
    winningLogit: Number(logits[bestIdx].toFixed(2)),
  };
}

export interface EvidenceSentence {
  index: number;
  text: string;
  score: number;
  matchedTerms: string[];
}

export function splitClinicalNoteSentences(note: string): string[] {
  // Split into dated SOAP blocks / paragraphs first so date anchors stay attached to their clinical context
  const blocks = note
    .split(/\n{2,}/)
    .map((b) => b.replace(/\n+/g, " ").trim())
    .filter((b) => b.length > 3);
  if (blocks.length > 1) return blocks;
  return note
    .split(/(?<=[。！？!?\n]|(?<!\d)\.(?!\d))\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

export function retrieveEvidenceSentences(
  clinicalNote: string,
  drugTerms: string[],
  anomalyType?: AnomalyType,
  anchorDates?: string[]
): EvidenceSentence[] {
  const sentences = splitClinicalNoteSentences(clinicalNote);
  const cueKeywords = anomalyType ? bundle.evidence_keywords[anomalyType] || [] : [];

  const cleanDrugTokens = drugTerms
    .flatMap((t) => t.split(/[\s/(),]+/))
    .map((t) => t.toLowerCase().trim())
    .filter((t) => t.length >= 2 && !/^\d+(mg|ml|tab|cap|inj|g|mcg)?$/i.test(t));

  const scored: EvidenceSentence[] = sentences.map((sent, idx) => {
    const lower = sent.toLowerCase();
    let score = 0;
    const matched = new Set<string>();

    // Strong date-anchor boost without double-counting YYYY-MM-DD and MM-DD on the same date
    for (const rawD of anchorDates || []) {
      if (!rawD) continue;
      const iso = rawD.slice(0, 10).toLowerCase();
      const mmdd = iso.slice(5);
      if (lower.includes(iso)) {
        score += 5.0;
        matched.add(iso);
      } else if (mmdd.length === 5 && lower.includes(mmdd)) {
        score += 3.5;
        matched.add(mmdd);
      }
    }

    for (const tok of cleanDrugTokens) {
      const isAscii = /^[\x00-\x7F]+$/.test(tok);
      const hit = isAscii
        ? new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(lower)
        : lower.includes(tok);
      if (hit) {
        score += 3.0;
        matched.add(tok);
      }
    }
    for (const kw of cueKeywords) {
      const isAscii = /^[\x00-\x7F]+$/.test(kw);
      const hit = isAscii
        ? new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(lower)
        : lower.includes(kw.toLowerCase());
      if (hit) {
        score += 1.2;
        matched.add(kw);
      }
    }
    return { index: idx, text: sent, score, matchedTerms: Array.from(matched) };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

export interface NlpPrediction {
  indication: string;
  indicationConfidence: number;
  indicationTopFeatures: FeatureAttribution[];
  linkage: "AE" | "MH" | "PROPHYLAXIS";
  linkageConfidence: number;
  linkageProbs: Record<string, number>;
  linkageTopFeatures: FeatureAttribution[];
  linkageIntercept: number;
  linkageWinningLogit: number;
  evidenceSentence: string;
  evidenceScore: number;
}

// scrubNegatedClauses is imported & re-exported from ../domain/parsers/negex (shared/ SSOT).

export function predictConMedContext(
  clinicalNote: string,
  cmtrt: string,
  cmdecod: string,
  priorToTrialDay1: boolean,
  anomalyType?: AnomalyType,
  fallbackIndication?: string,
  anchorDates?: string[]
): NlpPrediction {
  if (!clinicalNote || clinicalNote.trim().length < 3) {
    return {
      indication: "Indication Not Documented (Chart Review Required)",
      indicationConfidence: 0,
      indicationTopFeatures: [],
      linkage: priorToTrialDay1 ? "MH" : "AE",
      linkageConfidence: 0,
      linkageProbs: {},
      linkageTopFeatures: [],
      linkageIntercept: 0,
      linkageWinningLogit: 0,
      evidenceSentence: "",
      evidenceScore: 0,
    };
  }

  const extraTerms = [cmtrt, cmdecod];
  const ranked = retrieveEvidenceSentences(clinicalNote, extraTerms, anomalyType, anchorDates);
  const topEvidence = ranked.length > 0 && ranked[0].score > 0 ? ranked[0] : null;
  const rawTextToClassify = topEvidence ? topEvidence.text : clinicalNote;
  const textToClassify = scrubNegatedClauses(rawTextToClassify);

  if (textToClassify.length < 3) {
    return {
      indication: "Negated / Unspecified in Note (Verify Chart)",
      indicationConfidence: 0,
      indicationTopFeatures: [],
      linkage: priorToTrialDay1 ? "MH" : "AE",
      linkageConfidence: 0,
      linkageProbs: {},
      linkageTopFeatures: [],
      linkageIntercept: 0,
      linkageWinningLogit: 0,
      evidenceSentence: topEvidence ? topEvidence.text : "",
      evidenceScore: topEvidence ? topEvidence.score : 0,
    };
  }

  const indRes = runLinearModelWithXai(bundle.indication_model, IND_VOCAB_MAP, textToClassify, []);
  const lnkRes = runLinearModelWithXai(bundle.linkage_model, LNK_VOCAB_MAP, textToClassify, [
    {
      label: priorToTrialDay1 ? "Start < Trial Day 1" : "Start ≥ Trial Day 1",
      value: priorToTrialDay1 ? 1.5 : 0.0,
    },
  ]);

  // Require clear confidence (>= 0.45) to accept linear NLP guess; avoid OOD false positive on low confidence
  const isLowConf = indRes.confidence < 0.45;

  return {
    indication: isLowConf
      ? fallbackIndication
        ? `${fallbackIndication} [待補病歷適應症]`
        : "Indication Not Documented (Verify Chart)"
      : indRes.label,
    indicationConfidence: indRes.confidence,
    indicationTopFeatures: indRes.topFeatures,
    linkage: lnkRes.label as "AE" | "MH" | "PROPHYLAXIS",
    linkageConfidence: lnkRes.confidence,
    linkageProbs: lnkRes.probs,
    linkageTopFeatures: lnkRes.topFeatures,
    linkageIntercept: lnkRes.intercept,
    linkageWinningLogit: lnkRes.winningLogit,
    evidenceSentence: topEvidence ? topEvidence.text : "",
    evidenceScore: topEvidence ? topEvidence.score : 0,
  };
}

export const LOCAL_MODEL_METADATA = bundle.model_metadata;
