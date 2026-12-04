/**
 * Stage 2: Automated Structured EHR EDC Triage Classifier.
 * Separates raw hospital orders into EDC ConMed buckets (EXCLUDE / MH / AE / PROPHYLAXIS / PENDING_PI_CS_NCS).
 */

import { MultiSourceEhrContext } from "../types";
import { normalizeRouteGroup } from "../terminology";
import { estimateCtcaeV5 } from "./ctcaeEstimator";
import {
  NO_CTCAE,
  TriageOrderInput,
  TriageOutput,
  evaluateExclusionTriage,
  formatLabEn,
  formatLabZh,
  matchClinicalEvidence,
} from "./triageHelpers";

export function triageOrder(
  ord: TriageOrderInput,
  trialDay1: string | undefined,
  ehr: MultiSourceEhrContext | undefined,
  ipDates: Set<string>
): TriageOutput {
  const excluded = evaluateExclusionTriage(ord, ehr);
  if (excluded) return excluded;

  const protocol = ehr?.protocol_config;
  const excludeIndexTherapy = protocol?.exclude_index_disease_therapy !== false;
  const ctcaeMinAeGrade = protocol?.ctcae_min_ae_grade ?? 2;

  const decodComponents = ord.cmdecod.split(" / ").map((c) => c.trim().toUpperCase());
  const isProhibited = Boolean(
    (protocol?.prohibited_ingredients || []).some((ing) => decodComponents.includes(ing.trim().toUpperCase())) ||
      (protocol?.prohibited_atc_prefixes || []).some((pfx) => pfx && ord.atc_code.startsWith(pfx.toUpperCase()))
  );

  const {
    matchedProcedure,
    matchedAllergy,
    matchedLab,
    matchedIndexDx,
    matchedNewAeDx,
    matchedChronicMhDx,
  } = matchClinicalEvidence(ord, trialDay1, ehr);

  // 2A. Protocol Pre-medication (never swallow acute same-day Allergy/IRR rescue)
  const premedList = (protocol?.premed_ingredients || []).map((x) => x.toUpperCase());
  const inProtocolPremed = premedList.includes(ord.cmdecod.toUpperCase());
  const sameDayAsIp = ipDates.has(ord.start_date);
  const passesIpDateRule = protocol?.require_same_day_as_ip ? sameDayAsIp : true;
  const hasSameDayAllergyReaction = Boolean(matchedAllergy && matchedAllergy.recorded_date === ord.start_date);

  if (inProtocolPremed && passesIpDateRule && !hasSameDayAllergyReaction) {
    const pid = protocol?.protocol_id || "Protocol";
    return {
      category: "PROPHYLAXIS",
      reason_zh: sameDayAsIp
        ? `符合計畫書 ${pid} 規範之 Pre-medication 成分（${ord.cmdecod}），且與試驗用藥同日（${ord.start_date}）給藥（請確認非輸注過敏反應救援）`
        : `符合計畫書 ${pid} 規範之 Pre-medication 成分（${ord.cmdecod}）`,
      reason_en: sameDayAsIp
        ? `Matches ${pid} Protocol pre-medication list (${ord.cmdecod}) on study drug dosing date (${ord.start_date}); confirm not IRR rescue`
        : `Matches ${pid} Protocol pre-medication list (${ord.cmdecod})`,
      sources_zh: [sameDayAsIp ? `Protocol ${pid} 前處置（同日 ${ord.start_date.slice(5)}）` : `Protocol ${pid} 前處置清單`],
      sources_en: [sameDayAsIp ? `Protocol ${pid} Pre-med (${ord.start_date.slice(5)} IP day)` : `Protocol ${pid} Pre-med List`],
      indicationHint: `Protocol Pre-medication (${pid})`,
      ...NO_CTCAE,
      is_prohibited: isProhibited,
    };
  }

  // 2B. Surgical / invasive procedure prophylaxis (corroborated by Procedure record)
  if (ord.cmdecod === "CEFAZOLIN" && ord.is_stat && normalizeRouteGroup(ord.route) === "IV" && matchedProcedure) {
    return {
      category: "PROPHYLAXIS",
      reason_zh: `對應同日處置紀錄「${matchedProcedure.description_zh}」（${matchedProcedure.code}），屬侵入性處置前預防性抗生素`,
      reason_en: `Corroborated by same-day Procedure "${matchedProcedure.description}" (${matchedProcedure.code}) — pre-procedure prophylaxis`,
      sources_zh: [`處置紀錄：${matchedProcedure.description_zh}（${matchedProcedure.code}）`, "術前預防用藥"],
      sources_en: [`Procedure: ${matchedProcedure.description} (${matchedProcedure.code})`, "Prophylaxis"],
      indicationHint: `Procedure Prophylaxis (${matchedProcedure.description})`,
      ...NO_CTCAE,
      is_prohibited: isProhibited,
    };
  }

  const startedBeforeDay1 = Boolean(trialDay1 && ord.start_date < trialDay1);

  // 4B. Prior Antineoplastic Therapy (< Day 1 -> MH; >= Day 1 -> Pending PI)
  if (excludeIndexTherapy && (ord.atc_code.startsWith("L01") || (matchedIndexDx && ord.atc_code.startsWith("L")))) {
    if (startedBeforeDay1) {
      return {
        category: "MH",
        reason_zh: `依計畫書規範，試驗前（< Day 1）抗癌化療藥（${ord.cmdecod}）屬既往腫瘤治療史（Prior Cancer Therapy / MH）`,
        reason_en: `Prior antineoplastic therapy (${ord.cmdecod}) initiated before Day 1 -> Prior Cancer Therapy (MH)`,
        sources_zh: [
          matchedIndexDx ? `${matchedIndexDx.description_zh}（${matchedIndexDx.onset_date.slice(0, 4)} · ${matchedIndexDx.icd10}）` : "基礎惡性腫瘤治療 (ATC L01)",
          "Protocol 既往腫瘤治療",
        ],
        sources_en: [
          matchedIndexDx ? `${matchedIndexDx.description} (${matchedIndexDx.onset_date.slice(0, 4)} · ${matchedIndexDx.icd10})` : "Index Malignancy Therapy (ATC L01)",
          "Protocol Prior Cancer Therapy",
        ],
        indicationHint: matchedIndexDx ? matchedIndexDx.description : ord.default_indication,
        ...NO_CTCAE,
        is_prohibited: isProhibited,
      };
    }
    return {
      category: "PENDING_PI_CS_NCS",
      reason_zh: `試驗起日（≥ Day 1）新開立抗癌藥物（${ord.cmdecod}，ATC L01）——須由 PI 確認屬試驗背景化療（EX/EC）、後續抗癌治療或第二原發惡性腫瘤 SAE`,
      reason_en: `On/Post-Day 1 antineoplastic therapy (${ord.cmdecod}, ATC L01) — requires PI review (Background Chemo EX/EC vs. Subsequent Therapy vs. Second Primary Malignancy SAE)`,
      sources_zh: ["試驗期抗癌藥 (ATC L01)", "待 PI 確認（非自動歸 MH）"],
      sources_en: ["On-Study Antineoplastic (L01)", "Pending PI Review"],
      indicationHint: matchedIndexDx ? matchedIndexDx.description : null,
      ...NO_CTCAE,
      is_prohibited: isProhibited,
    };
  }

  // 5. Post-Day 1 uncorroborated PRN supportive -> Suspected Grade 1 (Pending PI unless protocol threshold = 1)
  if (ord.is_prn && !matchedNewAeDx && !matchedLab && !startedBeforeDay1) {
    const ctcae = estimateCtcaeV5(ord, undefined, undefined, true);
    const isGrade1Ae = ctcaeMinAeGrade === 1;
    return {
      category: isGrade1Ae ? "AE" : "PENDING_PI_CS_NCS",
      reason_zh: isGrade1Ae
        ? `計畫書門檻設為 Grade ≥ 1：PRN 輔助用藥標記為疑似 AE 訊號（${ctcae.rationale_zh}）`
        : "必要時（PRN）症狀輔助用藥，缺乏對應新診斷或檢驗異常——標記為待 PI 醫療裁定（是否列為 AE 及分級）",
      reason_en: isGrade1Ae
        ? `Protocol threshold Grade >= 1: PRN supportive Rx flagged as suspected AE signal (${ctcae.rationale_en})`
        : "As-needed (PRN) supportive Rx without objective dx/lab — flagged for PI medical determination (AE vs. non-AE)",
      sources_zh: ["必要時給藥 (PRN)", isGrade1Ae ? "AI 輔助訊號 Gr.1（待 PI 確認）" : "待 PI 醫療裁定"],
      sources_en: ["As-Needed (PRN)", isGrade1Ae ? "AI Signal Gr.1 (PI Review)" : "Pending PI Determination"],
      indicationHint: null,
      ctcae_grade: ctcae.grade,
      ctcae_term: ctcae.term,
      ctcae_rationale_zh: ctcae.rationale_zh,
      ctcae_rationale_en: ctcae.rationale_en,
      is_prohibited: isProhibited,
    };
  }

  // 6. Chronic MH (escalate to PENDING_PI_CS_NCS as suspected Worsening MH / TEAE if post-Day 1 lab worsened!)
  if (matchedChronicMhDx && (startedBeforeDay1 || (!matchedNewAeDx && ord.care_setting === "OPD"))) {
    const srcZh = [`${matchedChronicMhDx.description_zh}（${matchedChronicMhDx.onset_date.slice(0, 4)}起 · ${matchedChronicMhDx.icd10}）`];
    const srcEn = [`${matchedChronicMhDx.description} (since ${matchedChronicMhDx.onset_date.slice(0, 4)} · ${matchedChronicMhDx.icd10})`];
    if (!startedBeforeDay1 && matchedLab) {
      srcZh.push(formatLabZh(matchedLab), "疑似既有病史惡化 · 待 PI 裁定 TEAE");
      srcEn.push(formatLabEn(matchedLab), "Suspected Worsening MH · Pending PI TEAE Review");
      const c = estimateCtcaeV5(ord, matchedChronicMhDx, matchedLab, false);
      return {
        category: "PENDING_PI_CS_NCS",
        reason_zh: `既有病史「${matchedChronicMhDx.description_zh}」於試驗日後出現客觀數值惡化（${matchedLab.value}）——依 ICH E2A 須由 PI 裁定是否屬既有病史惡化之不良事件（Worsening MH / TEAE）`,
        reason_en: `Baseline "${matchedChronicMhDx.description}" showed post-Day 1 deterioration (${matchedLab.value}) — requires PI determination for Worsening MH (TEAE) per ICH E2A`,
        sources_zh: srcZh,
        sources_en: srcEn,
        indicationHint: `Worsening ${matchedChronicMhDx.description}`,
        ctcae_grade: c.grade,
        ctcae_term: c.term,
        ctcae_rationale_zh: `疑似既有病史惡化（${c.rationale_zh}）；請 PI 裁定是否通報 TEAE`,
        ctcae_rationale_en: `Suspected worsening baseline condition (${c.rationale_en}); PI to determine TEAE reporting`,
        is_prohibited: isProhibited,
      };
    }
    return {
      category: "MH",
      reason_zh: `對應既往病史「${matchedChronicMhDx.description_zh}」（${matchedChronicMhDx.onset_date.slice(0, 4)} 年起 · ${matchedChronicMhDx.icd10}）`,
      reason_en: `Matches baseline history "${matchedChronicMhDx.description}" (onset ${matchedChronicMhDx.onset_date.slice(0, 4)} · ${matchedChronicMhDx.icd10})`,
      sources_zh: srcZh,
      sources_en: srcEn,
      indicationHint: matchedChronicMhDx.description,
      ...NO_CTCAE,
      is_prohibited: isProhibited,
    };
  }

  // 7. Post-Day 1 Suspected AE corroborated by NEW_AE Diagnosis, Abnormal Lab/Vital, or Allergy
  if (matchedNewAeDx || matchedLab || matchedAllergy) {
    const ctcae = estimateCtcaeV5(ord, matchedNewAeDx, matchedLab, false);
    const srcZh: string[] = [];
    const srcEn: string[] = [];
    if (matchedNewAeDx) {
      srcZh.push(`${matchedNewAeDx.description_zh}（${matchedNewAeDx.onset_date.slice(5)}新發 · ${matchedNewAeDx.icd10}）`);
      srcEn.push(`${matchedNewAeDx.description} (${matchedNewAeDx.onset_date.slice(5)} · ${matchedNewAeDx.icd10})`);
    }
    if (matchedAllergy) {
      srcZh.push(`過敏通報：${matchedAllergy.reaction_zh}（${matchedAllergy.recorded_date.slice(5)}）`);
      srcEn.push(`AllergyIntolerance: ${matchedAllergy.reaction} (${matchedAllergy.recorded_date.slice(5)})`);
    }
    if (matchedLab) {
      srcZh.push(formatLabZh(matchedLab));
      srcEn.push(formatLabEn(matchedLab));
    }
    srcZh.push(`AI 參考分級 Gr.${ctcae.grade}（待 PI 確認）`);
    srcEn.push(`AI Ref Gr.${ctcae.grade} (PI Confirm)`);

    const reasonZh = matchedNewAeDx
      ? `對應試驗期新發診斷「${matchedNewAeDx.description_zh}」（${matchedNewAeDx.icd10}）${matchedAllergy ? `與過敏通報（${matchedAllergy.reaction_zh}）` : ""}${matchedLab ? `且客觀數值異常（${matchedLab.value}）` : ""}，AI 標記為疑似 AE（參考 Gr.${ctcae.grade}，最終判定須由 PI 確認）`
      : matchedAllergy
      ? `對應試驗期間新通報藥物過敏反應（${matchedAllergy.reaction_zh}），AI 標記為疑似 AE（參考 Gr.${ctcae.grade}，須由 PI 確認）`
      : `對應試驗期間客觀異常（${matchedLab!.item} ${matchedLab!.value}），AI 標記為疑似 AE（參考 Gr.${ctcae.grade}，須由 PI 確認）`;
    const reasonEn = matchedNewAeDx
      ? `Corroborated by post-Day 1 diagnosis "${matchedNewAeDx.description}" (${matchedNewAeDx.icd10})${matchedAllergy ? " + AllergyIntolerance" : ""}${matchedLab ? ` + ${matchedLab.value}` : ""} -> Suspected AE signal (AI ref Gr.${ctcae.grade}; PI confirmation required)`
      : matchedAllergy
      ? `Corroborated by newly recorded AllergyIntolerance (${matchedAllergy.reaction}) -> Suspected AE signal (AI ref Gr.${ctcae.grade}; PI confirmation required)`
      : `Corroborated by abnormal ${matchedLab!.item} (${matchedLab!.value}) -> Suspected AE signal (AI ref Gr.${ctcae.grade}; PI confirmation required)`;
    return {
      category: "AE",
      reason_zh: reasonZh,
      reason_en: reasonEn,
      sources_zh: srcZh,
      sources_en: srcEn,
      indicationHint: matchedNewAeDx
        ? matchedNewAeDx.description
        : matchedAllergy
        ? matchedAllergy.reaction
        : matchedLab
        ? ctcae.term || matchedLab.item
        : null,
      ctcae_grade: ctcae.grade,
      ctcae_term: ctcae.term,
      ctcae_rationale_zh: ctcae.rationale_zh,
      ctcae_rationale_en: ctcae.rationale_en,
      is_prohibited: isProhibited,
    };
  }

  // 8. Fallback: prior to Day 1 -> MH; on/after Day 1 without objective dx/lab -> Pending PI
  if (startedBeforeDay1 || matchedChronicMhDx || matchedIndexDx) {
    const refDx = matchedChronicMhDx || matchedIndexDx;
    return {
      category: "MH",
      reason_zh: refDx
        ? `對應既有病史「${refDx.description_zh}」（${refDx.icd10}）`
        : `起藥日（${ord.start_date}）早於試驗起始日（${trialDay1}），歸類為既往病史用藥`,
      reason_en: refDx
        ? `Matches baseline history "${refDx.description}" (${refDx.icd10})`
        : `Initiated (${ord.start_date}) prior to Trial Day 1 (${trialDay1}); baseline MH`,
      sources_zh: refDx ? [`${refDx.description_zh}（${refDx.icd10}）`] : ["早於試驗起始日 (Day 1 前)"],
      sources_en: refDx ? [`${refDx.description} (${refDx.icd10})`] : ["Prior to Trial Day 1"],
      indicationHint: refDx ? refDx.description : null,
      ...NO_CTCAE,
      is_prohibited: isProhibited,
    };
  }

  const ctcaeUncorr = estimateCtcaeV5(ord, undefined, undefined, true);
  const isGrade1Ae = ctcaeMinAeGrade === 1;
  return {
    category: isGrade1Ae ? "AE" : "PENDING_PI_CS_NCS",
    reason_zh: isGrade1Ae
      ? `計畫書門檻設為 Grade ≥ 1：試驗日後新增用藥標記為疑似 AE 訊號（${ord.start_date}，須由 PI 確認）`
      : `起藥日（${ord.start_date}）晚於試驗起始日，但尚未對應到明確新發診斷或異常檢驗——須由 PI 醫療裁定是否列為 AE`,
    reason_en: isGrade1Ae
      ? `Protocol threshold Grade >= 1: post-Day 1 order flagged as suspected AE signal (${ord.start_date}; PI confirmation required)`
      : `Started (${ord.start_date}) on/after Trial Day 1 without corroborated new diagnosis/lab — requires PI medical determination`,
    sources_zh: isGrade1Ae ? ["晚於 Day 1", "AI 參考 Gr.1（待 PI 確認）"] : ["晚於 Day 1（缺客觀異常）", "待 PI 醫療裁定"],
    sources_en: isGrade1Ae ? ["Post Day 1", "AI Ref Gr.1 (PI Confirm)"] : ["Post Day 1 (No Objective Flag)", "Pending PI Determination"],
    indicationHint: null,
    ctcae_grade: ctcaeUncorr.grade,
    ctcae_term: ctcaeUncorr.term,
    ctcae_rationale_zh: ctcaeUncorr.rationale_zh,
    ctcae_rationale_en: ctcaeUncorr.rationale_en,
    is_prohibited: isProhibited,
  };
}
