import React from "react";
import evalData from "../data/evaluationResults.json";
import { Lang, TRANSLATIONS } from "../i18n/translations";
import { TaiwanFhirDeploymentPreview } from "./TaiwanFhirDeploymentPreview";

interface Props {
  lang: Lang;
}

const CATEGORY_LABELS: Record<string, { zh: string; en: string }> = {
  ER_TO_WARD_DUPLICATE: { zh: "轉床重複開藥 (n=18)", en: "Bed-Transfer Duplicate (n=18)" },
  EARLY_REFILL_LEFTOVER: { zh: "提早回診藥量順延 (n=18)", en: "Early Refill Carry-over (n=18)" },
  DOSE_TITRATION: { zh: "劑量調整分段 (n=14)", en: "Dose Titration Split (n=14)" },
  PRN_STAT_CONTEXTUAL: { zh: "STAT / PRN 臨床例外 (n=12)", en: "STAT / PRN Exception (n=12)" },
  COMPOUND_MULTI_ANOMALY: { zh: "複合多重矛盾 (n=10)", en: "Compound Multi-Anomaly (n=10)" },
  CLEAN_CONTROL: { zh: "無矛盾對照組 (n=8)", en: "Clean Control (n=8)" },
};

const STAGE_LABELS_ZH: Record<string, string> = {
  stage_a_cpoe_naive: "Stage A：純 CPOE 醫囑（原始轉床、未區分住院順延）",
  stage_b_athena_pharm: "Stage B：＋ OHDSI Athena（保留複方 NDC→ATC）與藥局清理",
  stage_c_adt_inpatient_engine: "Stage C：＋ 修正 ADT 轉床與住院狀態機（純 CPOE）",
  ref_emar_operational: "獨立參考基準：床邊 eMAR 實際給藥（僅報作業負荷，不自評）",
};

function fmtPValue(p: number): string {
  if (p < 0.0001) return "p < 0.0001";
  return `p = ${p.toFixed(4)}`;
}

export const MethodologyAndEvalSection: React.FC<Props> = ({ lang }) => {
  const t = TRANSLATIONS[lang];
  const {
    ablation_study,
    nlp_model_evaluation,
    arithmetic_stress_test,
    workflow_time_simulation,
    mimic_iv_external_validation: ext,
  } = evalData;

  const indCv = nlp_model_evaluation.indication_5fold_cv;
  const linkCv = nlp_model_evaluation.linkage_5fold_cv;
  const pop = ext.temporal_split_population;
  const cov = ext.terminology_coverage_1m_audit;
  const study = ext.cpoe_vs_independent_emar_study;
  const cpoeStages = study.cpoe_stages;
  const emarRef = study.emar_operational_reference;
  const testStrat = study.test_2020_2022_stratified;
  const testStageC = testStrat.cpoe_stages[2];
  const testEmarRef = testStrat.emar_operational_reference;
  const ed = ext.mimic_iv_ed_linkage;
  const note = ext.mimic_iv_note_audit;

  const stageA = cpoeStages[0];
  const stageB = cpoeStages[1];
  const stageC = cpoeStages[2];
  const stageADd = stageA.drug_day_vs_independent_emar!;
  const stageCDd = stageC.drug_day_vs_independent_emar!;
  const stageCAlert = stageC.alert_audit_vs_independent_emar!;
  const stageCDup = stageCAlert.duplicate_alerts_only!;
  const testStageCDd = testStageC.drug_day_vs_independent_emar!;
  const testStageCDup = testStageC.alert_audit_vs_independent_emar!.duplicate_alerts_only!;
  const stageACounts = stageA.anomaly_type_counts as Partial<Record<string, number>>;
  const stageCCounts = stageC.anomaly_type_counts as Partial<Record<string, number>>;
  const stageAEarlyCount = stageACounts.EARLY_REFILL_LEFTOVER ?? 0;
  const stageAErDup = stageACounts.ER_TO_WARD_DUPLICATE ?? 0;
  const stageCErDup = stageCCounts.ER_TO_WARD_DUPLICATE ?? 0;
  const stageCTitration = stageCCounts.DOSE_TITRATION ?? 0;
  const stageCPrnStat = stageCCounts.PRN_STAT_CONTEXTUAL ?? 0;
  const erDupLift = stageAErDup > 0 ? (stageCErDup / stageAErDup).toFixed(1) : "N/A";
  const granDiff = (
    stageCAlert.timestamp_false_overlap_pct - stageCAlert.calendar_day_false_overlap_pct
  ).toFixed(1);

  return (
    <section id="methodology" className="border-t border-slate-200 bg-white py-14">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 space-y-12">
        {/* 1. Methods & Explainability */}
        <div className="max-w-4xl">
          <h2 className="text-xl font-bold tracking-tight text-slate-900">{t.methTitle}</h2>
          <p className="mt-2 text-sm leading-7 text-slate-600">
            {lang === "zh"
              ? "為避免大型語言模型直接處理臨床日期算術與餘藥累計時產生幻覺（Hallucination），同時確保臨床試驗資料符合可追溯與可解釋性要求（Explainable AI, XAI），本系統採用混合神經符號架構（Hybrid Neuro-Symbolic Architecture）："
              : "To eliminate calendar arithmetic hallucinations while maintaining clinical trial auditability and intrinsic explainability (XAI), the system separates deterministic symbolic reasoning from lightweight bilingual clinical text classification:"}
          </p>

          <ul className="mt-4 list-disc space-y-2.5 pl-5 text-sm leading-7 text-slate-700">
            <li>
              <strong className="text-slate-900">
                {lang === "zh"
                  ? "雙層詞彙標準化與三階段安全優先序（WHO ATC / OHDSI Athena OMOP v5）："
                  : "Two-Tier Terminology Standardization & 3-Phase Safety Guards (WHO ATC / OHDSI Athena OMOP v5): "}
              </strong>
              {lang === "zh"
                ? `前端離線層維護 ${cov.local_dict_families} 類高頻併用藥物（含台灣院內品名、複方藥、強效 CYP3A4 抑制劑與 RxNorm 處方），採三階段優先序（複方與未登錄複方防呆 → 有效主藥 → 純稀釋液排除）與嚴格英數詞邊界正規比對，防止跨類子字串誤配與 IV 食鹽水稀釋主藥誤刪；後端離線分析管線整合 OHDSI Athena OMOP v5（NDC → RxNorm 完整保留複方成分 → 依途徑挑選 WHO ATC），並依 GCP ALCOA+ 原則完整保留原始醫囑藥名（CMTRT）。`
                : `The browser layer maintains ${cov.local_dict_families} curated trial drug families (including fixed-dose combos & strong CYP3A4 inhibitors) with 3-phase precedence (combos & unmapped-combo guard → active drugs → standalone diluent exclusions) and strict ASCII word-boundary matching; the offline pipeline links OHDSI Athena OMOP v5 (NDC → multi-ingredient RxNorm → route-aware WHO ATC) while preserving raw hospital names (CMTRT).`}
            </li>
            <li>
              <strong className="text-slate-900">
                {lang === "zh"
                  ? "住院／門診分流之確定性時序狀態機與跨語言一致性驗證："
                  : "Setting-Aware Deterministic Temporal Engine & Cross-Language Parity: "}
              </strong>
              {lang === "zh"
                ? "嚴格區分「門診慢箋提早領藥順延（淨餘藥累計，調藥即時歸零）」與「住院跨單位不順延（轉床重複開藥／同日重複醫囑，並保留短期院內橋接後之原常規續用尾段）」；同步比對劑量、頻次與給藥途徑（IV → PO 轉換觸發分段），跨語言核心時序規則（Rule 1–5）與詞彙／劑量／頻次／NegEx 模組經 545 組隨機壓力測試驗證 Python 與 TypeScript 0/545 差異，且佐證欄位僅呈現實際檢索到之藥局／ADT／eMAR 紀錄，絕不偽造缺漏佐證。"
                : "Separates outpatient early-refill carry-over (net stockpiling reset on titration) from inpatient non-carryover transitions (preserving resumed standing-order tails after short inpatient bridges), verifies dose/frequency/route changes (IV→PO), achieves 0/545 Python↔TypeScript mismatches across randomized fuzz tests (drugs, doses, frequencies, NegEx & Rules 1–5), and never fabricates absent Pharmacy/ADT/eMAR citations."}
            </li>
            <li>
              <strong className="text-slate-900">
                {lang === "zh"
                  ? "無洩漏本地可解釋雙語小模型與對照基準檢定（Intrinsic XAI NLP）："
                  : "Leak-Free Client-Side Interpretable Bilingual NLP & Paired Baselines (Intrinsic XAI): "}
              </strong>
              {lang === "zh"
                ? "以字元 n-gram（char_wb, 2–4 grams, max_df=0.85）TF-IDF 搭配 L2 多類別邏輯迴歸訓練 267.8 KB 輕量模型（零 API Key、100% 瀏覽器離線運行），內建訓練與推論一致之 NegEx 雙語否定詞濾除（涵蓋 ROS 逗號列舉、轉折截斷與偽否定保護），並於唯一範本層級執行 Nested 5-Fold 交叉驗證（0 範本重疊）、1,000× Bootstrap 95% CI 與對數空間精確 McNemar 配對檢定，誠實與分詞基線及兩行規則基線對照。"
                : "A 267.8 KB char_wb TF-IDF (max_df=0.85) + L2 Logistic Regression model runs 100% offline with train/serve-aligned NegEx bilingual negation scrubbing (ROS comma lists, contrastive & pseudo-negation guards), evaluated via unique-template Nested 5-Fold CV (0 overlap), 1,000× Bootstrap 95% CIs, and log-space Exact Two-Sided McNemar paired tests against word-TF-IDF, majority, and 2-line rule baselines."}
            </li>
            <li>
              <strong className="text-slate-900">
                {lang === "zh"
                  ? "住院層級（hadm_id）無循環真實世界外部驗證與 PhysioNet DUA 合規："
                  : "Admission-Level (hadm_id) Non-Circular External Validation & PhysioNet DUA Compliance: "}
              </strong>
              {lang === "zh"
                ? `本機離線串流整合 MIMIC-IV v3.1（${pop.total_patients_in_mimic_iv.toLocaleString()} 位病患）、OHDSI Athena OMOP v5、MIMIC-IV-ED v2.2 與 MIMIC-IV-Note v2.2，依 anchor_year_group 執行 2008–2016 / 2017–2019 / 2020–2022 零重疊時間切分。為杜絕循環驗證、排除 2008–2016 未導入 eMAR 之歷史住院混雜並消除跨住院重疊的真陰性膨脹，嚴格鎖定「具床邊 eMAR 佐證之住院次（${study.fixed_cohort_subjects} 位受試者、${study.fixed_cohort_admissions.toLocaleString()} 次住院、${study.fixed_cohort_patient_days.toLocaleString()} 人日）」，以單次住院網格計算 Cohen's κ，並將重複開藥告警自劑量調整與 PRN/STAT 獨立抽離進行藥理給藥間隔視窗審計，同時額外報告 2020–2022 測試視窗分層結果。公開程式庫零個資、零原始個案列。`
                : `Offline local streaming links MIMIC-IV v3.1 (${pop.total_patients_in_mimic_iv.toLocaleString()} patients), OHDSI Athena OMOP v5, MIMIC-IV-ED v2.2, and MIMIC-IV-Note v2.2 under a zero-overlap 2008–2022 temporal split. To eliminate circular self-evaluation, pre-eMAR 2008–2016 admission contamination, and cross-readmission TN inflation, bedside eMAR serves strictly as an independent reference on eMAR-verified admissions only (${study.fixed_cohort_subjects} subjects, ${study.fixed_cohort_admissions.toLocaleString()} admissions, ${study.fixed_cohort_patient_days.toLocaleString()} patient-days) using a per-admission (hadm_id) Kappa grid, stratified duplicate-only dosing-window auditing, and a dedicated 2020–2022 held-out test sensitivity analysis. Zero PHI or raw rows are stored.`}
            </li>
          </ul>
        </div>

        {/* 2. Real-World External Validation (Tables 1A–1C) */}
        <div className="border-t border-slate-200 pt-10 space-y-8">
          <div className="max-w-4xl">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">{t.evalTitle}</h2>
            <p className="mt-2 text-sm leading-7 text-slate-600">
              {lang === "zh"
                ? `實驗嚴格區分兩層：(一) 真實世界跨資料庫外部驗證（Table 1A–1C，串流審計 MIMIC-IV v3.1 100 萬筆處方、n=${pop.cohort_multi_transfer_subjects_with_rx} 轉床佇列與 n=${study.fixed_cohort_subjects} 固定 eMAR 獨立參考佇列，並結合 OHDSI Athena、ED medrecon 與 Note）；(二) 確定性規則單元規格驗證與無洩漏 NLP 對照實驗（Table 2–4）。`
                : `Evaluation separates: (1) Real-world multi-database external validation (Tables 1A–1C, auditing 1M MIMIC-IV v3.1 prescriptions, n=${pop.cohort_multi_transfer_subjects_with_rx} multi-transfer patients, and a fixed n=${study.fixed_cohort_subjects} independent eMAR reference cohort alongside Athena, ED medrecon, and Note); and (2) Deterministic unit verification & leak-free NLP baseline tests (Tables 2–4).`}
            </p>
          </div>

          {/* Tables 1A & 1B */}
          <div className="grid gap-10 lg:grid-cols-2">
            {/* Table 1A: 1M Terminology Audit */}
            <div>
              <div className="mb-2 text-xs font-semibold text-slate-800">
                {lang === "zh"
                  ? "Table 1A. 真實 100 萬筆 MIMIC-IV 處方詞彙標準化審計（依比對層級分列）"
                  : "Table 1A. 1M MIMIC-IV Prescription Standardization Audit (By Task Layer)"}
              </div>
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-800">
                    <th className="py-2 pr-2 whitespace-nowrap">{lang === "zh" ? "標準化層級" : "Standardization Layer"}</th>
                    <th className="py-2 px-1.5 text-right whitespace-nowrap">{lang === "zh" ? "MAIN 覆蓋" : "MAIN Cov."}</th>
                    <th className="py-2 pl-2">{lang === "zh" ? "比對機制與品質備註" : "Key & Quality Audit"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 border-b border-slate-900">
                  <tr className="text-slate-600">
                    <td className="py-2.5 pr-2">
                      {lang === "zh"
                        ? `前端離線 ${cov.local_dict_families} 類字典`
                        : `Local ${cov.local_dict_families}-Family Dict`}
                    </td>
                    <td className="py-2.5 px-1.5 text-right font-mono">
                      {cov.manual_dict_main_coverage_pct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 pl-2 text-slate-500">
                      {lang === "zh"
                        ? `自由文本詞邊界比對 · 5 類已知誤配回歸 = ${cov.known_5_substring_regression_total}`
                        : `Free-text boundary match · 5 known substring regressions = ${cov.known_5_substring_regression_total}`}
                    </td>
                  </tr>
                  <tr className="font-semibold text-slate-900">
                    <td className="py-2.5 pr-2">
                      {lang === "zh"
                        ? "OHDSI Athena（RxNorm 成分）"
                        : "OHDSI Athena (RxNorm Ingr.)"}
                    </td>
                    <td className="py-2.5 px-1.5 text-right font-mono">
                      {cov.athena_rxnorm_main_coverage_pct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 pl-2 font-normal text-slate-600">
                      {lang === "zh"
                        ? `美國 NDC 查表（有效 NDC ${cov.athena_rxnorm_of_valid_ndc_pct.toFixed(2)}%）· 保留 ${cov.athena_multi_ingredient_combo_pct.toFixed(2)}% 複方（${cov.athena_multi_ingredient_combo_rows.toLocaleString()} 筆）`
                        : `US NDC lookup (${cov.athena_rxnorm_of_valid_ndc_pct.toFixed(2)}% valid NDC) · ${cov.athena_multi_ingredient_combo_pct.toFixed(2)}% multi-ingredient combos (${cov.athena_multi_ingredient_combo_rows.toLocaleString()})`}
                    </td>
                  </tr>
                  <tr className="font-semibold text-slate-900">
                    <td className="py-2.5 pr-2">
                      {lang === "zh"
                        ? "OHDSI Athena（WHO ATC）"
                        : "OHDSI Athena (WHO ATC)"}
                    </td>
                    <td className="py-2.5 px-1.5 text-right font-mono">
                      {cov.athena_who_atc_main_coverage_pct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 pl-2 font-normal text-slate-600">
                      {lang === "zh"
                        ? "RxNorm → ATC 對應 · 依途徑（眼用／全身）區分碼別"
                        : "RxNorm → ATC map · route-aware ophthalmic vs. systemic selection"}
                    </td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-2 text-xs leading-6 text-slate-500">
                {lang === "zh"
                  ? `掃描 hosp/prescriptions.csv.gz 前 ${cov.prescriptions_scanned.toLocaleString()} 筆（含 ${cov.main_prescriptions_scanned.toLocaleString()} 筆 MAIN 處方）。註：自由文本詞彙字典與美國 11 碼 NDC 結構查表屬不同任務層級（非直接比較）；落地台灣醫院時，後端將串接衛福部健保十碼藥品代碼（NHI Drug Code）至 WHO ATC／RxNorm 對應表，取代美國 NDC。`
                  : `Audited first ${cov.prescriptions_scanned.toLocaleString()} prescriptions (${cov.main_prescriptions_scanned.toLocaleString()} MAIN). Free-text dictionary matching and US 11-digit NDC lookup are distinct tasks (not an apples-to-apples comparison); Taiwan deployment bridges NHI 10-digit drug codes to WHO ATC/RxNorm in place of US NDC.`}
              </p>
            </div>

            {/* Table 1B: Real Temporal Split & Cross-Module Shift */}
            <div>
              <div className="mb-2 text-xs font-semibold text-slate-800">
                {lang === "zh"
                  ? "Table 1B. MIMIC-IV v3.1 真實時間切分與跨模組覆蓋漂移（0 重疊）"
                  : "Table 1B. MIMIC-IV v3.1 Temporal Split & Cross-Module Shift (0 Overlap)"}
              </div>
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-800">
                    <th className="py-2 pr-2">{lang === "zh" ? "時間視窗（切分）" : "Window (Split)"}</th>
                    <th className="py-2 px-1.5 text-right">{lang === "zh" ? "佇列人數" : "Cohort n"}</th>
                    <th className="py-2 px-1.5 text-right">ICD-10</th>
                    <th className="py-2 px-1.5 text-right">eMAR</th>
                    <th className="py-2 pl-1.5 text-right">Note v2.2</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 border-b border-slate-900 font-mono">
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-800">2008–2016 (Train)</td>
                    <td className="py-2.5 px-1.5 text-right text-slate-700">{pop.cohort_by_split.train_2008_2016}</td>
                    <td className="py-2.5 px-1.5 text-right text-slate-700">
                      {pop.real_temporal_shift.icd10_pct_2008_2016.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-1.5 text-right text-slate-700">
                      {pop.real_temporal_shift.emar_subject_coverage_2008_2016_pct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pl-1.5 text-right text-slate-700">
                      {note.coverage_by_split_pct.train.toFixed(1)}%
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-800">2017–2019 (Val)</td>
                    <td className="py-2.5 px-1.5 text-right text-slate-700">{pop.cohort_by_split.val_2017_2019}</td>
                    <td className="py-2.5 px-1.5 text-right text-slate-700">
                      {pop.real_temporal_shift.icd10_pct_2017_2019.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-1.5 text-right text-slate-700">
                      {pop.real_temporal_shift.emar_subject_coverage_2017_2019_pct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pl-1.5 text-right text-slate-700">
                      {note.coverage_by_split_pct.val.toFixed(1)}%
                    </td>
                  </tr>
                  <tr className="font-semibold text-slate-900">
                    <td className="py-2.5 pr-2 font-sans">2020–2022 (Test)</td>
                    <td className="py-2.5 px-1.5 text-right">{pop.cohort_by_split.test_2020_2022}</td>
                    <td className="py-2.5 px-1.5 text-right">
                      {pop.real_temporal_shift.icd10_pct_2020_2022.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-1.5 text-right">
                      {pop.real_temporal_shift.emar_subject_coverage_2020_2022_pct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pl-1.5 text-right text-red-700">
                      {note.coverage_by_split_pct.test.toFixed(1)}%
                    </td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-2 text-xs leading-6 text-slate-500">
                {lang === "zh"
                  ? `跨模組連結發現：(1) 2020–2022 測試期達 100% ICD-10 與 98.4% eMAR，但 MIMIC-IV-Note v2.2 出院病摘覆蓋為 0.0%（1,006 份病摘中位 ${note.median_note_chars.toLocaleString()} 字元、${note.notes_with_explicit_negation_cues_pct.toFixed(1)}% 含顯性否定）；(2) 同佇列 ${ed.admissions_with_ed_stay_pct}%（${ed.admissions_with_ed_stay}/${ed.cohort_admissions_total}）住院經急診收治，將 MIMIC-IV-ED 居家用藥清單（medrecon）經 Athena 比對住院醫囑（${ed.admission_medrec_evaluated_stays} 次住院、${ed.admission_medrec_home_ingredients.toLocaleString()} 筆成分）發現：入院續用 ${ed.admission_medrec_continued_inpatient_pct.toFixed(1)}%、暫停或差異高達 ${ed.admission_medrec_held_or_discrepant_pct.toFixed(1)}%。`
                  : `Cross-module findings: (1) 2020–2022 reaches 100% ICD-10 and 98.4% eMAR while MIMIC-IV-Note v2.2 drops to 0.0% (${note.cohort_admissions_with_discharge_note.toLocaleString()} notes, median ${note.median_note_chars.toLocaleString()} chars, ${note.notes_with_explicit_negation_cues_pct.toFixed(1)}% explicit negation); (2) ${ed.admissions_with_ed_stay_pct}% (${ed.admissions_with_ed_stay}/${ed.cohort_admissions_total}) of stays enter via ED, where linking ED home medrecon to inpatient orders via Athena (${ed.admission_medrec_evaluated_stays} stays, ${ed.admission_medrec_home_ingredients.toLocaleString()} home ingredients) shows ${ed.admission_medrec_continued_inpatient_pct.toFixed(1)}% continued inpatient vs. ${ed.admission_medrec_held_or_discrepant_pct.toFixed(1)}% held or discrepant at admission.`}
              </p>
            </div>
          </div>

          {/* Table 1C: Non-Circular Admission-Level CPOE vs. Independent Bedside eMAR Study */}
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-800">
              {lang === "zh"
                ? `Table 1C. 住院層級（hadm_id）無循環 CPOE vs. 獨立床邊 eMAR 用藥誤判實測（固定具 eMAR 住院 ${study.fixed_cohort_admissions.toLocaleString()} 次／n = ${study.fixed_cohort_subjects} 人／${study.fixed_cohort_patient_days.toLocaleString()} 人日；單次住院 κ 網格與 1,000× 病患分群 Bootstrap 95% CI）`
                : `Table 1C. Admission-Level (hadm_id) Non-Circular CPOE vs. Independent Bedside eMAR Study (${study.fixed_cohort_admissions.toLocaleString()} eMAR-Verified Admissions / n = ${study.fixed_cohort_subjects} / ${study.fixed_cohort_patient_days.toLocaleString()} Patient-Days; Per-Admission κ Grid & 1,000× Cluster Bootstrap 95% CI)`}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-800">
                    <th className="py-2 pr-3">{lang === "zh" ? "系統階段（固定住院分母）" : "Pipeline Stage (Fixed Admissions)"}</th>
                    <th className="py-2 px-1.5 text-right">{lang === "zh" ? "告警/百人日 [95% CI]" : "Alerts/100 Pt-D [95% CI]"}</th>
                    <th className="py-2 px-1.5 text-right">{lang === "zh" ? "EDC/百人日" : "EDC/100 Pt-D"}</th>
                    <th className="py-2 px-1.5 text-right">{lang === "zh" ? "幽靈列 %" : "Ghost %"}</th>
                    <th className="py-2 px-1.5 text-right">{lang === "zh" ? "人日 Sens / PPV" : "Day Sens / PPV"}</th>
                    <th className="py-2 px-1.5 text-right">{lang === "zh" ? "人日 F1 · 單院 κ [95% CI]" : "Day F1 · Adm κ [95% CI]"}</th>
                    <th className="py-2 pl-1.5 text-right">{lang === "zh" ? "全告警時戳 / 重複劑量窗偽重疊" : "All ts-FP / Dup-Window FP"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 border-b border-slate-900 font-mono">
                  {cpoeStages.map((st) => {
                    const dd = st.drug_day_vs_independent_emar!;
                    const al = st.alert_audit_vs_independent_emar!;
                    const dup = al.duplicate_alerts_only;
                    const isStageC = st.stage_id === "stage_c_adt_inpatient_engine";
                    return (
                      <tr key={st.stage_id} className={isStageC ? "font-semibold text-slate-900" : "text-slate-600"}>
                        <td className="py-2.5 pr-3 font-sans">
                          {lang === "zh" ? STAGE_LABELS_ZH[st.stage_id] || st.stage : st.stage}
                        </td>
                        <td className="py-2.5 px-1.5 text-right">
                          {st.alerts_per_100_patient_days.toFixed(1)}{" "}
                          <span className="text-[10px] font-normal text-slate-500">
                            [{st.alerts_per_100_patient_days_95ci[0].toFixed(0)}, {st.alerts_per_100_patient_days_95ci[1].toFixed(0)}]
                          </span>
                        </td>
                        <td className="py-2.5 px-1.5 text-right">{st.edc_rows_per_100_patient_days.toFixed(1)}</td>
                        <td className="py-2.5 px-1.5 text-right">{st.post_discharge_ghost_edc_pct.toFixed(2)}%</td>
                        <td className="py-2.5 px-1.5 text-right">
                          {dd.sensitivity_pct.toFixed(1)}% / {dd.ppv_pct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-1.5 text-right">
                          {dd.f1_pct.toFixed(1)}% · {dd.cohens_kappa.toFixed(3)}{" "}
                          <span className="text-[10px] font-normal text-slate-500">
                            [{dd.cohens_kappa_95ci[0].toFixed(2)}, {dd.cohens_kappa_95ci[1].toFixed(2)}]
                          </span>
                        </td>
                        <td className="py-2.5 pl-1.5 text-right text-red-700">
                          {al.timestamp_false_overlap_pct.toFixed(1)}%
                          {isStageC && dup ? (
                            <span className="block text-[10px] font-normal text-slate-700">
                              {lang === "zh"
                                ? `重複告警劑量窗 ${dup.dosing_window_false_overlap_pct.toFixed(1)}% [${dup.dosing_window_false_overlap_95ci[0].toFixed(1)}, ${dup.dosing_window_false_overlap_95ci[1].toFixed(1)}]`
                                : `Dup window ${dup.dosing_window_false_overlap_pct.toFixed(1)}% [${dup.dosing_window_false_overlap_95ci[0].toFixed(1)}, ${dup.dosing_window_false_overlap_95ci[1].toFixed(1)}]`}
                            </span>
                          ) : (
                            <span className="ml-1 text-[10px] font-normal text-slate-500">
                              [{al.timestamp_false_overlap_95ci[0].toFixed(1)}, {al.timestamp_false_overlap_95ci[1].toFixed(1)}]
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {/* Strictly Separated Operational Reference Row — ZERO Self-Evaluation */}
                  <tr className="border-t-2 border-slate-400 bg-slate-50 text-slate-700">
                    <td className="py-2.5 pr-3 font-sans font-medium text-slate-900">
                      {lang === "zh" ? STAGE_LABELS_ZH[emarRef.stage_id] : emarRef.stage}
                    </td>
                    <td className="py-2.5 px-1.5 text-right font-semibold text-slate-900">
                      {emarRef.alerts_per_100_patient_days.toFixed(1)}{" "}
                      <span className="text-[10px] font-normal text-slate-500">
                        [{emarRef.alerts_per_100_patient_days_95ci[0].toFixed(0)}, {emarRef.alerts_per_100_patient_days_95ci[1].toFixed(0)}]
                      </span>
                    </td>
                    <td className="py-2.5 px-1.5 text-right font-semibold text-slate-900">
                      {emarRef.edc_rows_per_100_patient_days.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-1.5 text-right">{emarRef.post_discharge_ghost_edc_pct.toFixed(2)}%</td>
                    <td className="py-2.5 px-1.5 text-right font-sans text-[11px] text-slate-500">N/A (Ref)</td>
                    <td className="py-2.5 px-1.5 text-right font-sans text-[11px] text-slate-500">
                      {lang === "zh" ? "獨立參考標準（不自評）" : "Reference Standard (No Self-Eval)"}
                    </td>
                    <td className="py-2.5 pl-1.5 text-right font-sans text-[11px] text-slate-500">N/A (Ref)</td>
                  </tr>
                  {/* Held-Out 2020–2022 Temporal Test Window Stratified Sensitivity Row */}
                  <tr className="border-t border-slate-300 text-slate-700">
                    <td className="py-2.5 pr-3 font-sans">
                      {lang === "zh"
                        ? `分層敏感度（2020–2022 測試視窗 Stage C：${testStrat.fixed_cohort_admissions} 次住院／n=${testStrat.fixed_cohort_subjects}）`
                        : `Sensitivity (2020–2022 Held-Out Test Stage C: ${testStrat.fixed_cohort_admissions} stays / n=${testStrat.fixed_cohort_subjects})`}
                    </td>
                    <td className="py-2.5 px-1.5 text-right">
                      {testStageC.alerts_per_100_patient_days.toFixed(1)}{" "}
                      <span className="text-[10px] text-slate-500">
                        (eMAR {testEmarRef.alerts_per_100_patient_days.toFixed(1)})
                      </span>
                    </td>
                    <td className="py-2.5 px-1.5 text-right">{testStageC.edc_rows_per_100_patient_days.toFixed(1)}</td>
                    <td className="py-2.5 px-1.5 text-right font-semibold text-slate-900">
                      {testStageC.post_discharge_ghost_edc_pct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-1.5 text-right">
                      {testStageCDd.sensitivity_pct.toFixed(1)}% / {testStageCDd.ppv_pct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-1.5 text-right">
                      {testStageCDd.f1_pct.toFixed(1)}% · {testStageCDd.cohens_kappa.toFixed(3)}{" "}
                      <span className="text-[10px] text-slate-500">
                        [{testStageCDd.cohens_kappa_95ci[0].toFixed(2)}, {testStageCDd.cohens_kappa_95ci[1].toFixed(2)}]
                      </span>
                    </td>
                    <td className="py-2.5 pl-1.5 text-right text-red-700">
                      {testStageC.alert_audit_vs_independent_emar!.timestamp_false_overlap_pct.toFixed(1)}%
                      <span className="block text-[10px] text-slate-700">
                        {lang === "zh"
                          ? `重複劑量窗 ${testStageCDup.dosing_window_false_overlap_pct.toFixed(1)}% [${testStageCDup.dosing_window_false_overlap_95ci[0].toFixed(1)}, ${testStageCDup.dosing_window_false_overlap_95ci[1].toFixed(1)}]`
                          : `Dup window ${testStageCDup.dosing_window_false_overlap_pct.toFixed(1)}% [${testStageCDup.dosing_window_false_overlap_95ci[0].toFixed(1)}, ${testStageCDup.dosing_window_false_overlap_95ci[1].toFixed(1)}]`}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-2 max-w-5xl text-xs leading-6 text-slate-500">
              {lang === "zh"
                ? `關鍵實證（住院層級 hadm_id 零循環設計）：(1) 階段 A→C 全程僅用 CPOE/Pharmacy/ADT（絕不輸入 eMAR），於固定 ${study.fixed_cohort_admissions.toLocaleString()} 次具 eMAR 住院（${study.fixed_cohort_subjects} 人／${study.fixed_cohort_patient_days.toLocaleString()} 住院人日）上，將獨立 eMAR 用藥人日 PPV 由 ${stageADd.ppv_pct.toFixed(1)}% 提升至 ${stageCDd.ppv_pct.toFixed(1)}%（超估用藥率 ${stageADd.over_exposure_rate_pct.toFixed(1)}%→${stageCDd.over_exposure_rate_pct.toFixed(1)}%）、單次住院網格 Cohen's κ 由 ${stageADd.cohens_kappa.toFixed(3)} 躍升至 ${stageCDd.cohens_kappa.toFixed(3)}（保留短期院內橋接尾段使 Stage B→C 敏感度穩定維持 ${stageB.drug_day_vs_independent_emar!.sensitivity_pct.toFixed(1)}%→${stageCDd.sensitivity_pct.toFixed(1)}%），每百人日告警降幅 ${study.cpoe_stage_a_to_c_alert_rate_change_pct}%（${stageA.alerts_per_100_patient_days.toFixed(1)}→${stageC.alerts_per_100_patient_days.toFixed(1)}），出院幽靈列降至 ${stageC.post_discharge_ghost_edc_pct.toFixed(2)}%（2020–2022 測試視窗更達 0.00%），並將住院誤計順延（${stageAEarlyCount.toLocaleString()}→0）歸零、轉床重複檢出提升 ${erDupLift} 倍（${stageAErDup}→${stageCErDup}）；註：Stage B→C 之 EDC 列數上升（${stageB.edc_rows_per_100_patient_days.toFixed(1)}→${stageC.edc_rows_per_100_patient_days.toFixed(1)}／百人日）係因合規將 ${stageCTitration.toLocaleString()} 筆調藥與 ${stageCPrnStat.toLocaleString()} 筆 PRN/STAT 獨立分段為 CDISC SDTM CM 列之刻意權衡；(2) 分層告警審計——即使將純重複開藥告警（n=${stageCDup.audited_duplicate_alerts.toLocaleString()}，排除調藥與 PRN/STAT）抽離並採藥理給藥間隔視窗比對 eMAR，仍有高達 ${stageCDup.dosing_window_false_overlap_pct.toFixed(1)}%（[${stageCDup.dosing_window_false_overlap_95ci[0].toFixed(1)}%, ${stageCDup.dosing_window_false_overlap_95ci[1].toFixed(1)}%]）未於床邊重疊給藥（僅 ${stageCDup.dosing_window_concurrent_pct.toFixed(1)}% 屬實質劑量窗重疊；全告警精確時戳非重疊為 ${stageCAlert.timestamp_false_overlap_pct.toFixed(1)}%、日曆日為 ${stageCAlert.calendar_day_false_overlap_pct.toFixed(1)}%，粒度差 ${granDiff} 個百分點）；(3) 2020–2022 現代測試視窗（100% ICD-10、98.4% eMAR）展現一致結果（Stage C PPV ${testStageCDd.ppv_pct.toFixed(1)}%、κ ${testStageCDd.cohens_kappa.toFixed(3)}、重複劑量窗偽重疊 ${testStageCDup.dosing_window_false_overlap_pct.toFixed(1)}%、eMAR 作業基準 ${testEmarRef.alerts_per_100_patient_days.toFixed(1)} 告警／百人日）。`
                : `Key admission-level (hadm_id) non-circular findings (${study.fixed_cohort_admissions.toLocaleString()} eMAR-verified admissions, n=${study.fixed_cohort_subjects}, ${study.fixed_cohort_patient_days.toLocaleString()} patient-days): (1) Using CPOE/Pharmacy/ADT only (zero eMAR input), Stage A→C lifts independent drug-day PPV from ${stageADd.ppv_pct.toFixed(1)}% to ${stageCDd.ppv_pct.toFixed(1)}% (over-exposure ${stageADd.over_exposure_rate_pct.toFixed(1)}%→${stageCDd.over_exposure_rate_pct.toFixed(1)}%) and per-admission Cohen's κ from ${stageADd.cohens_kappa.toFixed(3)} to ${stageCDd.cohens_kappa.toFixed(3)} (preserving short inpatient bridge tails keeps Stage B→C sensitivity at ${stageB.drug_day_vs_independent_emar!.sensitivity_pct.toFixed(1)}%→${stageCDd.sensitivity_pct.toFixed(1)}%), cuts alerts/100 pt-days by ${study.cpoe_stage_a_to_c_alert_rate_change_pct}% (${stageA.alerts_per_100_patient_days.toFixed(1)}→${stageC.alerts_per_100_patient_days.toFixed(1)}), lowers ghost rows to ${stageC.post_discharge_ghost_edc_pct.toFixed(2)}% (0.00% in 2020–2022), eliminates ${stageAEarlyCount.toLocaleString()} erroneous inpatient carry-overs (→0), and lifts bed-transfer duplicate detection ${erDupLift}× (${stageAErDup}→${stageCErDup}); Stage B→C EDC rows/100 pt-days rise (${stageB.edc_rows_per_100_patient_days.toFixed(1)}→${stageC.edc_rows_per_100_patient_days.toFixed(1)}) as an intentional SDTM tradeoff separating ${stageCTitration.toLocaleString()} titrations and ${stageCPrnStat.toLocaleString()} PRN/STAT orders; (2) Stratified alert audit: isolating duplicate-only alerts (n=${stageCDup.audited_duplicate_alerts.toLocaleString()}, excluding titrations & PRN/STAT) under a pharmacological dosing-interval window still yields ${stageCDup.dosing_window_false_overlap_pct.toFixed(1)}% [${stageCDup.dosing_window_false_overlap_95ci[0].toFixed(1)}%, ${stageCDup.dosing_window_false_overlap_95ci[1].toFixed(1)}%] non-overlapping false duplicate alerts (${stageCDup.dosing_window_concurrent_pct.toFixed(1)}% true bedside dosing-window overlap; all-alert exact timestamp FP ${stageCAlert.timestamp_false_overlap_pct.toFixed(1)}% vs. ${stageCAlert.calendar_day_false_overlap_pct.toFixed(1)}% calendar-day, ${granDiff}-pp artifact); (3) Results replicate cleanly on the 2020–2022 held-out test window (PPV ${testStageCDd.ppv_pct.toFixed(1)}%, κ ${testStageCDd.cohens_kappa.toFixed(3)}, 0.00% ghost, dup-window FP ${testStageCDup.dosing_window_false_overlap_pct.toFixed(1)}%, eMAR ref ${testEmarRef.alerts_per_100_patient_days.toFixed(1)} alerts/100 pt-days).`}
            </p>
          </div>
        </div>

        {/* 3. Deterministic Rule Unit Verification & Leak-Free NLP Baseline Comparisons (Tables 2–4) */}
        <div className="border-t border-slate-200 pt-10">
          <h3 className="text-base font-bold tracking-tight text-slate-900">
            {lang === "zh"
              ? "確定性規則單元規格驗證與無洩漏雙語 NLP 對照實驗（Unit Verification & Baselines）"
              : "Deterministic Rule Unit Verification & Leak-Free Bilingual NLP Baselines"}
          </h3>
          <p className="mt-2 max-w-4xl text-sm leading-7 text-slate-600">
            {lang === "zh"
              ? "註：以下 Table 2–3 為 80 組合成邊界情境之「確定性規則單元規格驗證」（規則本身無可調統計參數，故不宣稱 Train/Val/Test 泛化切分），同步通過 24 項單元測試與 545 組 Python↔TypeScript 隨機對照測試（0/545 差異）及 13 項前端安全斷言；真實世界外部驗證請見上方 Table 1A–1C。"
              : "Note: Tables 2–3 serve as an 80-spec Deterministic Rule Unit Verification Suite (zero tunable rule parameters—no statistical split generalization is claimed), backed by 24 Python unit tests, 545 randomized Python↔TypeScript fuzz parity checks (0/545 mismatches), and 13 frontend clinical safety assertions. Real-world external validation is reported in Tables 1A–1C above."}
          </p>

          <div className="mt-6 grid gap-10 lg:grid-cols-2">
            {/* Table 2: Deterministic Rule Unit Verification */}
            <div>
              <div className="mb-2 text-xs font-semibold text-slate-800">
                {lang === "zh"
                  ? "Table 2. 確定性規則單元規格消融驗證（80 組合成規格）"
                  : "Table 2. Deterministic Rule Unit Spec Verification (80 Synthetic Specs)"}
              </div>
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-800">
                    <th className="py-2 pr-2">{lang === "zh" ? "規則配置" : "Rule Configuration"}</th>
                    <th className="py-2 px-1.5 text-right">{lang === "zh" ? "通過規格" : "Specs Passed"}</th>
                    <th className="py-2 px-1.5 text-right">{lang === "zh" ? "嚴格 F1" : "Strict F1"}</th>
                    <th className="py-2 pl-1.5 text-right">{lang === "zh" ? "餘藥 MAE" : "Leftover MAE"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 border-b border-slate-900 font-mono">
                  {ablation_study.map((row) => {
                    const isOurs = row.id === "proposed_hybrid";
                    return (
                      <tr key={row.id} className={isOurs ? "font-semibold text-slate-900" : "text-slate-600"}>
                        <td className="py-2.5 pr-2 font-sans">
                          {lang === "zh" ? row.name_zh : row.name_en}
                        </td>
                        <td className="py-2.5 px-1.5 text-right">
                          {row.specs_passed} / {row.specs_total}
                        </td>
                        <td className="py-2.5 px-1.5 text-right">
                          {(row.strict_f1 * 100).toFixed(1)}%
                        </td>
                        <td className="py-2.5 pl-1.5 text-right">
                          {row.leftover_days_mae.toFixed(2)} d
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-2 text-xs leading-6 text-slate-500">
                {lang === "zh"
                  ? "註：僅導入 WHO ATC（Baseline 2）雖將規格通過數由 14/80 升至 54/80，但因未區分調藥與 PRN/STAT 例外，誤將舊劑量剩餘日計為餘藥使 MAE 惡化至 2.85 天；完整確定性規則通過 80/80 單元規格（MAE = 0.00 天）。"
                  : "Note: WHO ATC alone lifts passed specs from 14/80 to 54/80 but worsens leftover MAE to 2.85d by miscounting discontinued strengths; full deterministic rules pass 80/80 unit specs (0.00d MAE)."}
              </p>
            </div>

            {/* Table 3: Per-Category Unit Spec Accuracy */}
            <div>
              <div className="mb-2 text-xs font-semibold text-slate-800">
                {lang === "zh"
                  ? "Table 3. 六大規則單元情境通過率細分（n = 80）"
                  : "Table 3. Per-Category Deterministic Unit Pass Rate (n = 80)"}
              </div>
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-800">
                    <th className="py-2 pr-3">{lang === "zh" ? "規則驗證類別" : "Unit Spec Category"}</th>
                    <th className="py-2 px-2 text-right">Raw String</th>
                    <th className="py-2 px-2 text-right">ATC Only</th>
                    <th className="py-2 pl-2 text-right">Full Rules</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 border-b border-slate-900 font-mono">
                  {Object.keys(CATEGORY_LABELS).map((catKey) => {
                    const b1 =
                      (ablation_study[0].per_category_accuracy as Record<string, number>)[catKey] ?? 0;
                    const b2 =
                      (ablation_study[1].per_category_accuracy as Record<string, number>)[catKey] ?? 0;
                    const hy =
                      (ablation_study[2].per_category_accuracy as Record<string, number>)[catKey] ?? 0;
                    return (
                      <tr key={catKey}>
                        <td className="py-2 pr-3 font-sans text-slate-700">
                          {lang === "zh" ? CATEGORY_LABELS[catKey].zh : CATEGORY_LABELS[catKey].en}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-500">{(b1 * 100).toFixed(0)}%</td>
                        <td className="py-2 px-2 text-right text-slate-600">{(b2 * 100).toFixed(0)}%</td>
                        <td className="py-2 pl-2 text-right font-semibold text-slate-900">
                          {(hy * 100).toFixed(0)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Table 4: Leak-Free NLP Nested 5-Fold CV + Paired Baselines & Exact McNemar Tests */}
          <div className="mt-8 max-w-5xl">
            <div className="mb-2 text-xs font-semibold text-slate-800">
              {lang === "zh"
                ? "Table 4. 無洩漏雙語小模型（Nested 5-Fold CV + 對照基線與精確 McNemar 檢定）、日曆壓力測試與理論耗時說明"
                : "Table 4. Leak-Free Local Bilingual NLP (Nested 5-Fold CV + Exact McNemar Baselines), Calendar Stress Test & Theoretical Timing Note"}
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-y border-slate-900 text-[11px] font-semibold text-slate-800">
                  <th className="py-2 pr-3">{lang === "zh" ? "評估項目" : "Evaluation Task"}</th>
                  <th className="py-2 px-3">{lang === "zh" ? "無洩漏指標 [95% CI] 與基線對照" : "Leak-Free Metric [95% CI] & Baselines"}</th>
                  <th className="py-2 pl-3">{lang === "zh" ? "精確 McNemar 檢定與方法學判讀" : "Exact McNemar Test & Interpretation"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 border-b border-slate-900 text-slate-700">
                <tr>
                  <td className="py-2.5 pr-3 font-medium text-slate-900">
                    Indication (10-class CMINDC)
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    char_wb F1 {(indCv.macro_f1 * 100).toFixed(1)}%{" "}
                    <span className="text-[10px] text-slate-500">
                      [{(indCv.macro_f1_95ci[0] * 100).toFixed(1)}%, {(indCv.macro_f1_95ci[1] * 100).toFixed(1)}%]
                    </span>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      vs. Word-TFIDF {(indCv.baselines_and_mcnemar.word_tfidf_baseline.macro_f1 * 100).toFixed(1)}% ·
                      Majority {(indCv.baselines_and_mcnemar.majority_class_baseline.accuracy * 100).toFixed(1)}% ·
                      Test {(indCv.train_val_test.test_macro_f1 * 100).toFixed(1)}%
                    </div>
                  </td>
                  <td className="py-2.5 pl-3 text-slate-500">
                    {lang === "zh"
                      ? `n=${indCv.samples_unique} 唯一範本（0 重疊）：char_wb 顯著優於空白分詞 Word-TFIDF（McNemar ${fmtPValue(indCv.baselines_and_mcnemar.word_tfidf_baseline.mcnemar_vs_proposed.exact_two_sided_p)}）與多數類（${fmtPValue(indCv.baselines_and_mcnemar.majority_class_baseline.mcnemar_vs_proposed.exact_two_sided_p)}），實證中英夾雜病歷採字元 n-gram 之價值，同時確認純線性模型須搭配 ICD-10 與 HITL`
                      : `n=${indCv.samples_unique} unique templates (0 overlap): char_wb significantly beats whitespace Word-TFIDF (McNemar ${fmtPValue(indCv.baselines_and_mcnemar.word_tfidf_baseline.mcnemar_vs_proposed.exact_two_sided_p)}) and Majority (${fmtPValue(indCv.baselines_and_mcnemar.majority_class_baseline.mcnemar_vs_proposed.exact_two_sided_p)}), validating char n-grams on unsegmented bilingual text while confirming ICD-10 + HITL remain required`}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 font-medium text-slate-900">
                    AE / MH / Prophylaxis Linkage
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    char_wb F1 {(linkCv.macro_f1 * 100).toFixed(1)}%{" "}
                    <span className="text-[10px] text-slate-500">
                      [{(linkCv.macro_f1_95ci[0] * 100).toFixed(1)}%, {(linkCv.macro_f1_95ci[1] * 100).toFixed(1)}%]
                    </span>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      vs. 2-Line Rule {(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}% ·
                      Word-TFIDF {(linkCv.baselines_and_mcnemar.word_tfidf_baseline.macro_f1 * 100).toFixed(1)}% ·
                      E2E {(nlp_model_evaluation.benchmark_80_linkage_accuracy * 100).toFixed(1)}%
                    </div>
                  </td>
                  <td className="py-2.5 pl-3 text-slate-500">
                    {lang === "zh"
                      ? `n=${linkCv.samples_unique} 唯一範本（移除所有 (AE)/(MH) 標籤且訓練／推論一致 NegEx）：兩行規則基線（prior→MH；預防關鍵字→PROPHYLAXIS；其餘→AE）顯著優於純小樣本線性分類器（${(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}% vs. ${(linkCv.macro_f1 * 100).toFixed(1)}%，McNemar ${fmtPValue(linkCv.baselines_and_mcnemar.trivial_rule_baseline.mcnemar_vs_proposed.exact_two_sided_p)}；線性模型顯著優於多數類 ${fmtPValue(linkCv.baselines_and_mcnemar.majority_class_baseline.mcnemar_vs_proposed.exact_two_sided_p)}），直接提供統計實證說明為何系統以結構化規則＋Trial Day 1 為主、267.8 KB 線性模型僅任可解釋文字輔助下界`
                      : `n=${linkCv.samples_unique} unique templates (all (AE)/(MH) tags stripped, train/serve-aligned NegEx): the 2-line deterministic rule significantly outperforms the small-corpus linear classifier (${(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}% vs. ${(linkCv.macro_f1 * 100).toFixed(1)}%, McNemar ${fmtPValue(linkCv.baselines_and_mcnemar.trivial_rule_baseline.mcnemar_vs_proposed.exact_two_sided_p)}; linear beats Majority ${fmtPValue(linkCv.baselines_and_mcnemar.majority_class_baseline.mcnemar_vs_proposed.exact_two_sided_p)}), statistically justifying structured rules + Trial Day 1 as primary with the 267.8 KB linear model strictly as an interpretable text-only lower bound`}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 font-medium text-slate-900">
                    {lang === "zh" ? "跨月餘藥日曆算術壓力測試" : "Cross-Month Carry-over Arithmetic"}
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    Ours {arithmetic_stress_test.deterministic_engine_mae_days.toFixed(2)}d vs. 30d-approx{" "}
                    {arithmetic_stress_test.uniform_30d_heuristic_mae_days.toFixed(2)}d vs. No-carryover{" "}
                    {arithmetic_stress_test.no_carryover_baseline_mae_days.toFixed(2)}d
                  </td>
                  <td className="py-2.5 pl-3 text-slate-500">
                    {lang === "zh"
                      ? "驗證確定性日曆引擎於 28/30/31 天跨月邊界之零誤差"
                      : "Confirms zero calendar drift across 28/30/31-day boundaries"}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 font-medium text-slate-900">
                    {lang === "zh" ? "理論步驟耗時推估（非實測）" : "Theoretical Step Estimate (Non-Empirical)"}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-500">
                    {workflow_time_simulation.manual_seconds_per_case}s →{" "}
                    {workflow_time_simulation.hitl_assisted_seconds_per_case}s（{lang === "zh" ? "理論推估" : "estimate"}）
                  </td>
                  <td className="py-2.5 pl-3 text-slate-500">
                    {lang === "zh"
                      ? "非真實受試者計時實測，已自首頁移除；待 IRB 核准後執行研究護理師交叉計時試驗"
                      : "Non-empirical step-count estimate (excluded from Hero KPIs); prospective IRB CRN crossover timing study planned"}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* 4. Academic Journal-Style Discussion & Limitations */}
        <div id="discussion" className="max-w-4xl border-t border-slate-200 pt-10">
          <h2 className="text-xl font-bold tracking-tight text-slate-900">{t.discussionTitle}</h2>

          <div className="mt-4 space-y-4 text-sm leading-7 text-slate-700">
            <p>
              <strong className="text-slate-900">
                {lang === "zh" ? "主要實證發現與臨床資訊意義：" : "Principal Empirical Findings: "}
              </strong>
              {lang === "zh"
                ? `本次住院層級（hadm_id）無循環 MIMIC-IV v3.1 跨資料庫外部驗證揭示四項單靠合成資料無法發現的真實臨床資訊現象：(1) 於固定 ${study.fixed_cohort_admissions.toLocaleString()} 次具 eMAR 住院（${study.fixed_cohort_subjects} 人／${study.fixed_cohort_patient_days.toLocaleString()} 住院人日）上，原始 CPOE 醫囑之用藥人日 PPV 僅 ${stageADd.ppv_pct.toFixed(1)}%（逾半數預測人日未實際給藥），導入 Athena 詞彙清理、修正 ADT 轉床索引與住院不順延狀態機（Stage A→C，全程不碰 eMAR）可將用藥人日 PPV 推升至 ${stageCDd.ppv_pct.toFixed(1)}%（單次住院 Cohen's κ ${stageADd.cohens_kappa.toFixed(3)}→${stageCDd.cohens_kappa.toFixed(3)}，2020–2022 測試視窗更達 PPV ${testStageCDd.ppv_pct.toFixed(1)}%、κ ${testStageCDd.cohens_kappa.toFixed(3)}）並降低 ${Math.abs(study.cpoe_stage_a_to_c_alert_rate_change_pct)}% 告警密度；(2) 然而純 CPOE 仍存在明顯天花板——即使將純重複開藥告警（n=${stageCDup.audited_duplicate_alerts.toLocaleString()}）抽離並採藥理給藥間隔視窗比對床邊 eMAR，仍有 ${stageCDup.dosing_window_false_overlap_pct.toFixed(1)}% 未實際重疊給藥（全告警精確時戳非重疊為 ${stageCAlert.timestamp_false_overlap_pct.toFixed(1)}%，較日曆日高 ${granDiff} 個百分點），證實住院端 ConMed 核對整合 eMAR 之必要性；(3) 連結 MIMIC-IV-ED 居家用藥清單（medrecon）發現 ${ed.admission_medrec_held_or_discrepant_pct.toFixed(1)}% 居家慢性處方於入院後暫停或異動，顯示入院跨層級核對對正確填寫 EDC 停藥日（CMENDTC）至關重要；(4) 2020–2022 測試期雖達 100% ICD-10 與 98.4% eMAR，但 MIMIC-IV-Note v2.2 覆蓋率為 0.0%，印證臨床核對系統必須以結構化跨表融合為主幹。`
                : `Admission-level (hadm_id) non-circular external validation across MIMIC-IV v3.1 surfaced four findings invisible in synthetic suites: (1) across ${study.fixed_cohort_admissions.toLocaleString()} eMAR-verified admissions (n=${study.fixed_cohort_subjects}, ${study.fixed_cohort_patient_days.toLocaleString()} patient-days), naive CPOE drug-day PPV is only ${stageADd.ppv_pct.toFixed(1)}% (over half unadministered), while CPOE-only Stage A→C lifts PPV to ${stageCDd.ppv_pct.toFixed(1)}% (per-admission Cohen's κ ${stageADd.cohens_kappa.toFixed(3)}→${stageCDd.cohens_kappa.toFixed(3)}; 2020–2022 test PPV ${testStageCDd.ppv_pct.toFixed(1)}%, κ ${testStageCDd.cohens_kappa.toFixed(3)}) and reduces alert density by ${Math.abs(study.cpoe_stage_a_to_c_alert_rate_change_pct)}%; (2) yet CPOE hits a structural ceiling—even after isolating duplicate-only alerts (n=${stageCDup.audited_duplicate_alerts.toLocaleString()}) under a pharmacological dosing-interval window, ${stageCDup.dosing_window_false_overlap_pct.toFixed(1)}% never overlapped at bedside eMAR (all-alert exact timestamp FP ${stageCAlert.timestamp_false_overlap_pct.toFixed(1)}%, a ${granDiff}-pp gap vs. calendar-day), demonstrating why inpatient ConMed reconciliation requires eMAR integration; (3) linking MIMIC-IV-ED home medrecon to inpatient orders shows ${ed.admission_medrec_held_or_discrepant_pct.toFixed(1)}% of chronic home medications are held or discrepant upon admission; and (4) severe cross-version shift (0.0% Note v2.2 coverage in 2020–2022 vs. 98.4% eMAR) proves pipelines cannot rely on free-text notes alone.`}
            </p>

            <p>
              <strong className="text-slate-900">
                {lang === "zh" ? "研究限制、跨院遷移性與誤差分析：" : "Limitations, Transportability & Error Analysis: "}
              </strong>
              {lang === "zh"
                ? `本研究明確揭露五項限制：(1) 門診順延外部驗證缺口——MIMIC-IV 為美國重症住院資料庫（本佇列住院端門診順延觸發為 0 筆），雖已透過 ED medrecon 量化入院居家藥品核對差異（${ed.admission_medrec_held_or_discrepant_pct.toFixed(1)}%），台灣門診 28 天慢性病連續處方箋提早領藥與順從性仍待健保／院內門診資料驗證；(2) 詞彙遷移性——OHDSI Athena ${cov.athena_rxnorm_main_coverage_pct.toFixed(2)}% 覆蓋仰賴美國 11 碼 NDC，台灣臨床場域須串接健保十碼藥品代碼對照表而非 NDC；(3) 輕量線性 NLP 下界——無洩漏 10 類適應症 Nested 5-Fold Macro-F1 為 ${(indCv.macro_f1 * 100).toFixed(1)}%（[${(indCv.macro_f1_95ci[0] * 100).toFixed(1)}%, ${(indCv.macro_f1_95ci[1] * 100).toFixed(1)}%]），且 3 類 AE/MH/預防歸屬由兩行結構化規則顯著勝出（${(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}% vs. ${(linkCv.macro_f1 * 100).toFixed(1)}%，McNemar ${fmtPValue(linkCv.baselines_and_mcnemar.trivial_rule_baseline.mcnemar_vs_proposed.exact_two_sided_p)}），故線性模型僅作結構化 ICD-10／檢驗與人工覆核之輔助層；(4) 時戳與日曆粒度——前端標準 CSV／SDTM 介面以日為單位（YYYY-MM-DD），未來須支援完整 ISO-8601 時戳匯入以消除同日換藥誤判；(5) 法規邊界——瀏覽器操作紀錄僅為展示原型，正式臨床試驗上線前須串接後端不可竄改之 21 CFR Part 11 稽核軌跡與機構 SSO。`
                : `Five limitations are explicitly documented: (1) Inpatient-only MIMIC scope—outpatient chronic-refill carry-over (0 triggers in inpatient MIMIC) still requires Taiwan NHI outpatient cohort validation despite ED medrecon admission linkage (${ed.admission_medrec_held_or_discrepant_pct.toFixed(1)}% held/discrepant); (2) Terminology transportability—Athena's ${cov.athena_rxnorm_main_coverage_pct.toFixed(2)}% coverage relies on US 11-digit NDCs, whereas Taiwan hospitals must map via NHI 10-digit drug codes; (3) Linear NLP lower bound—leak-free 10-class Indication Nested 5-Fold F1 is ${(indCv.macro_f1 * 100).toFixed(1)}% [${(indCv.macro_f1_95ci[0] * 100).toFixed(1)}%, ${(indCv.macro_f1_95ci[1] * 100).toFixed(1)}%] and 3-class linkage is significantly outperformed by a 2-line deterministic rule (${(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}% vs. ${(linkCv.macro_f1 * 100).toFixed(1)}%, McNemar ${fmtPValue(linkCv.baselines_and_mcnemar.trivial_rule_baseline.mcnemar_vs_proposed.exact_two_sided_p)}), reinforcing structured ICD-10/Lab fusion and mandatory CRN/PI review; (4) Timestamp granularity—full ISO-8601 timestamps should supplement date-only SDTM spans to prevent same-day switch artifacts; and (5) Regulatory scope—client-side logs are prototype-only and require backend 21 CFR Part 11 persistence before production trials.`}
            </p>

            <p>
              <strong className="text-slate-900">
                {lang === "zh" ? "未來研究方向：" : "Future Work: "}
              </strong>
              {lang === "zh"
                ? "後續研究將朝三個方向推進：(1) 於公開臨床文本基準（如 n2c2 2018 ADE / 2022 Contextualized Medication Events）與通過 IRB 審查之台灣醫院中英病歷上，評估段落切分（Discharge Medications / Brief Hospital Course）結合院內離線開源醫學語言模型（LoRA）處理跨句否定與用藥原因抽取；(2) 完整對接台灣健保十碼藥品代碼、衛福部 TW Core FHIR IG（MedicationRequest / MedicationDispense / MedicationAdministration）與 MedDRA / WHO Drug 編碼服務；(3) 設計研究護理師前瞻性隨機交叉人因試驗，實證測量系統對 EDC 登錄時間與 Sponsor Data Query 發生率之真實影響。"
                : "Future work targets three directions: (1) benchmarking section-aware extraction (Discharge Medications / Brief Hospital Course) and on-premise LoRA biomedical LLMs on public clinical NLP corpora (n2c2 2018/2022) and IRB-approved Taiwan bilingual notes; (2) full Taiwan NHI 10-digit drug code, TW Core FHIR IG, and MedDRA/WHO Drug terminology server integration; and (3) a prospective randomized crossover usability trial with CRNs measuring empirical EDC transcription time and sponsor query rates."}
            </p>
          </div>
        </div>

        {/* 5. Taiwan Hospital TW Core FHIR Roadmap & Interactive SMART on FHIR Sidecar Preview */}
        <TaiwanFhirDeploymentPreview lang={lang} />
      </div>
    </section>
  );
};
