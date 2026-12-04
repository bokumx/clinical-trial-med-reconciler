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

function fmtPValue(p: number): string {
  if (p < 0.0001) return "p < 0.0001";
  return `p = ${p.toFixed(4)}`;
}

export const MethodologyAndEvalSection: React.FC<Props> = ({ lang }) => {
  const t = TRANSLATIONS[lang];
  const { ablation_study, nlp_model_evaluation, arithmetic_stress_test, workflow_time_simulation } = evalData;

  const indCv = nlp_model_evaluation.indication_5fold_cv;
  const linkCv = nlp_model_evaluation.linkage_5fold_cv;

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
                  ? "跨語言單一事實來源詞彙標準化（SSOT：WHO ATC × NLM RxNorm）："
                  : "Cross-Language Terminology SSOT (WHO ATC × NLM RxNorm): "}
              </strong>
              {lang === "zh"
                ? "Python 套件（conmed_engine）與前端純網域層（web/src/domain）共用 shared/ 詞彙與 CDISC 受控術語檔，涵蓋 77 類常見試驗併用藥（含 NLM RxCUI、完整繁體中文別名、強效 CYP3A4 抑制劑與固定複方護欄）及 2 類非併用藥排除項（共 79 類），正式區分口服與鼻胃管途徑（PO ≠ NG），並依 GCP ALCOA+ 原則完整保留原始醫囑藥名（CMTRT）。"
                : "Both the zero-dependency Python package (conmed_engine) and pure browser domain layer (web/src/domain) load shared/ terminology and CDISC Controlled Terminology JSON directly: 77 active ConMed families with verified NLM RxCUI and Traditional Chinese aliases + 2 non-ConMed exclusions (79 total), formal PO ≠ NG separation, and strict CMTRT preservation per GCP ALCOA+."}
            </li>
            <li>
              <strong className="text-slate-900">
                {lang === "zh"
                  ? "住院／門診分流之確定性時序狀態機與 150 組跨語言黃金契約："
                  : "Setting-Aware Deterministic Temporal Engine & 150 Cross-Language Golden Contracts: "}
              </strong>
              {lang === "zh"
                ? "嚴格區分「門診慢箋提早領藥順延（淨餘藥累計，調藥即時歸零）」與「住院跨單位不順延（轉床重複開藥／同日重複醫囑，保留短期院內橋接尾段，並設 eMAR 床邊雙給藥矛盾攔截）」；同步比對劑量、頻次與給藥途徑（IV → PO 觸發分段），經 150 組跨語言黃金契約向量與 4 位完整歷程病患驗證 Python ↔ TypeScript 100% 輸出一致。"
                : "Separates outpatient early-refill carry-over (net stockpiling reset on titration) from inpatient non-carryover transitions (preserving resumed standing-order tails after short bridges with eMAR contradiction alerts), verifies dose/frequency/route changes, and passes 150/150 cross-language golden contract vectors + 4 full longitudinal patient runs with 100% Python ↔ TypeScript parity."}
            </li>
            <li>
              <strong className="text-slate-900">
                {lang === "zh"
                  ? "無洩漏本地可解釋雙語小模型與對照基準檢定（Intrinsic XAI NLP）："
                  : "Leak-Free Client-Side Interpretable Bilingual NLP & Paired Baselines (Intrinsic XAI): "}
              </strong>
              {lang === "zh"
                ? "以字元 n-gram（char_wb, 2–4 grams, max_df=0.85）TF-IDF 搭配 L2 多類別邏輯迴歸訓練 267.8 KB 輕量模型（零 API Key、100% 瀏覽器離線運行），內建訓練與推論一致之雙語 NegEx v2 否定詞濾除（涵蓋 ROS 逗號列舉、轉折截斷與偽否定保護），並於唯一範本層級執行 Nested 5-Fold 交叉驗證（0 範本重疊）、1,000× Bootstrap 95% CI 與精確 McNemar 配對檢定。"
                : "A 267.8 KB char_wb TF-IDF (max_df=0.85) + L2 Logistic Regression model runs 100% offline with train/serve-aligned bilingual NegEx v2 scrubbing (ROS comma lists, contrastive & pseudo-negation guards), evaluated via unique-template Nested 5-Fold CV (0 overlap), 1,000× Bootstrap 95% CIs, and Exact Two-Sided McNemar paired tests."}
            </li>
            <li>
              <strong className="text-slate-900">
                {lang === "zh"
                  ? "HL7 FHIR R4 × 衛福部 TW Core IG 與 CDISC SDTM IG v3.4 標準閉環："
                  : "HL7 FHIR R4 × TW Core IG & CDISC SDTM IG v3.4 Standards Closure: "}
              </strong>
              {lang === "zh"
                ? "實作支援分頁與白名單重驗之 SMART on FHIR R4（EHR Launch 與 Standalone Launch，補收 MedicationStatement 與 DocumentReference、展開 Encounter.location[] 轉床鏈）、零相依 TW Core IG 即時驗證器，以及完整 26 欄 CM（無 Day 0 公式）＋ SUPPCM（7 顆標準 QNAM）＋ RELREC（RELTYPE=\"\"）＋ Dataset-JSON v1.1 與 12 條 Mini Pinnacle 21 即時檢核。"
                : "Implements paginated allowlist-verified SMART on FHIR R4 (EHR & Standalone Launch, MedicationStatement, DocumentReference, expanded Encounter.location[] transfer chains), a live zero-dep TW Core IG validator, and full 26-column SDTM CM (no Day 0) + 7-QNAM SUPPCM + RELREC (RELTYPE=\"\") + Dataset-JSON v1.1 with 12 live Mini Pinnacle 21 rules."}
            </li>
          </ul>
        </div>

        {/* 2. Deterministic Rule Unit Verification & Leak-Free NLP Baselines */}
        <div className="border-t border-slate-200 pt-10">
          <h2 className="text-xl font-bold tracking-tight text-slate-900">{t.evalTitle}</h2>
          <p className="mt-2 max-w-4xl text-sm leading-7 text-slate-600">
            {lang === "zh"
              ? "註：以下 Table 1–2 為 80 組合成邊界情境之「確定性規則單元規格驗證」（規則本身無可調統計參數，不宣稱臨床外部泛化），同步通過 24 項 Python 單元測試、170 項 Vitest 測試與 150 組 Python ↔ TypeScript 黃金契約（0 差異）；Table 3 為唯一範本零重疊 Nested 5-Fold CV 與精確 McNemar 配對檢定結果。"
              : "Note: Tables 1–2 report an 80-spec Deterministic Rule Unit Verification Suite (zero tunable rule parameters—no real-world clinical generalization is claimed here), paired with 24 Python unit tests, 170 Vitest tests, and 150 cross-language golden contracts (0 mismatches); Table 3 reports unique-template Nested 5-Fold CV and Exact McNemar paired baseline tests."}
          </p>

          <div className="mt-6 grid gap-10 lg:grid-cols-2">
            {/* Table 1: Deterministic Rule Unit Verification */}
            <div>
              <div className="mb-2 text-xs font-semibold text-slate-800">
                {lang === "zh"
                  ? "Table 1. 確定性規則單元規格消融驗證（80 組合成規格）"
                  : "Table 1. Deterministic Rule Unit Spec Verification (80 Synthetic Specs)"}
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
                        <td className="py-2.5 pr-2 font-sans">{lang === "zh" ? row.name_zh : row.name_en}</td>
                        <td className="py-2.5 px-1.5 text-right">
                          {row.specs_passed} / {row.specs_total}
                        </td>
                        <td className="py-2.5 px-1.5 text-right">{(row.strict_f1 * 100).toFixed(1)}%</td>
                        <td className="py-2.5 pl-1.5 text-right">{row.leftover_days_mae.toFixed(2)} d</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-2 text-xs leading-6 text-slate-500">
                {lang === "zh"
                  ? "註：僅導入 WHO ATC（對照組 2）雖將規格通過數由 14/80 升至 54/80，但因未區分調藥與 PRN/STAT 例外，誤將舊劑量剩餘日計為餘藥使 MAE 惡化至 2.85 天；完整確定性規則通過 80/80 單元規格（MAE = 0.00 天）。"
                  : "Note: WHO ATC alone lifts passed specs from 14/80 to 54/80 but worsens leftover MAE to 2.85d by miscounting discontinued strengths; full deterministic rules pass 80/80 unit specs (0.00d MAE)."}
              </p>
            </div>

            {/* Table 2: Per-Category Unit Spec Accuracy */}
            <div>
              <div className="mb-2 text-xs font-semibold text-slate-800">
                {lang === "zh"
                  ? "Table 2. 六大規則單元情境通過率細分（n = 80）"
                  : "Table 2. Per-Category Deterministic Unit Pass Rate (n = 80)"}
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
                    const b1 = (ablation_study[0].per_category_accuracy as Record<string, number>)[catKey] ?? 0;
                    const b2 = (ablation_study[1].per_category_accuracy as Record<string, number>)[catKey] ?? 0;
                    const hy = (ablation_study[2].per_category_accuracy as Record<string, number>)[catKey] ?? 0;
                    return (
                      <tr key={catKey}>
                        <td className="py-2 pr-3 font-sans text-slate-700">
                          {lang === "zh" ? CATEGORY_LABELS[catKey].zh : CATEGORY_LABELS[catKey].en}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-500">{(b1 * 100).toFixed(0)}%</td>
                        <td className="py-2 px-2 text-right text-slate-600">{(b2 * 100).toFixed(0)}%</td>
                        <td className="py-2 pl-2 text-right font-semibold text-slate-900">{(hy * 100).toFixed(0)}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Table 3: Leak-Free NLP Nested 5-Fold CV + Paired Baselines & Exact McNemar Tests */}
          <div className="mt-8 max-w-5xl">
            <div className="mb-2 text-xs font-semibold text-slate-800">
              {lang === "zh"
                ? "Table 3. 無洩漏雙語小模型（Nested 5-Fold CV + 對照基線與精確 McNemar 檢定）、日曆壓力測試與理論耗時說明"
                : "Table 3. Leak-Free Local Bilingual NLP (Nested 5-Fold CV + Exact McNemar Baselines), Calendar Stress Test & Theoretical Timing Note"}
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
                  <td className="py-2.5 pr-3 font-medium text-slate-900">Indication (10-class CMINDC)</td>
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
                      ? `n=${indCv.samples_unique} 唯一範本（0 重疊）：char_wb 顯著優於空白分詞 Word-TFIDF（McNemar ${fmtPValue(indCv.baselines_and_mcnemar.word_tfidf_baseline.mcnemar_vs_proposed.exact_two_sided_p)}）與多數類（${fmtPValue(indCv.baselines_and_mcnemar.majority_class_baseline.mcnemar_vs_proposed.exact_two_sided_p)}），實證中英夾雜病歷採字元 n-gram 之價值，同時確認純線性模型須搭配原文檢索與 HITL`
                      : `n=${indCv.samples_unique} unique templates (0 overlap): char_wb significantly beats whitespace Word-TFIDF (McNemar ${fmtPValue(indCv.baselines_and_mcnemar.word_tfidf_baseline.mcnemar_vs_proposed.exact_two_sided_p)}) and Majority (${fmtPValue(indCv.baselines_and_mcnemar.majority_class_baseline.mcnemar_vs_proposed.exact_two_sided_p)}), validating char n-grams on unsegmented bilingual notes while confirming chart retrieval + HITL remain essential`}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 font-medium text-slate-900">AE / MH / Prophylaxis Linkage</td>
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
                      ? `n=${linkCv.samples_unique} 唯一範本（移除所有標籤且訓練／推論一致 NegEx）：確定性時序規則（prior→MH；預防用藥→PROPHYLAXIS；其餘→AE）顯著優於純線性文字分類器（${(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}% vs. ${(linkCv.macro_f1 * 100).toFixed(1)}%，McNemar ${fmtPValue(linkCv.baselines_and_mcnemar.trivial_rule_baseline.mcnemar_vs_proposed.exact_two_sided_p)}），直接佐證結構化時序判斷應以確定性規則優先、文字模型與原文檢索作輔助佐證`
                      : `n=${linkCv.samples_unique} unique templates (all label cues stripped, train/serve-aligned NegEx): the deterministic temporal rule significantly outperforms the linear text classifier (${(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}% vs. ${(linkCv.macro_f1 * 100).toFixed(1)}%, McNemar ${fmtPValue(linkCv.baselines_and_mcnemar.trivial_rule_baseline.mcnemar_vs_proposed.exact_two_sided_p)}), empirically motivating deterministic rules as primary with text retrieval as traceable support`}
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
                      ? "驗證確定性日曆引擎於 28/30/31 天跨月邊界之零誤差（0.00 天 MAE）"
                      : "Confirms zero calendar drift across 28/30/31-day boundaries (0.00d MAE)"}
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

        {/* 3. Academic Journal-Style Discussion & Honest Limitations */}
        <div id="discussion" className="max-w-4xl border-t border-slate-200 pt-10">
          <h2 className="text-xl font-bold tracking-tight text-slate-900">{t.discussionTitle}</h2>

          <div className="mt-4 space-y-4 text-sm leading-7 text-slate-700">
            <p>
              <strong className="text-slate-900">
                {lang === "zh" ? "核心架構洞察與可驗證設計：" : "Core Architectural Findings: "}
              </strong>
              {lang === "zh"
                ? `單元規格消融與無洩漏配對檢定指出兩項臨床系統設計關鍵：(1) 在跨品名轉床重複開藥、門診提早領藥餘藥順延與劑量調整分段上，單靠詞彙標準化（Table 1 對照組 2）雖可將規格通過率由 14/80 提升至 54/80，卻因未區分調藥停用與 PRN/STAT 使餘藥 MAE 惡化至 2.85 天，必須結合住院／門診狀態機與跨月精確日曆算術（0.00 天 MAE）方能同時確保正確性與可重現性（150/150 跨語言黃金契約 100% 一致）；(2) 在 AE／MH／預防用藥歸屬上，兩行確定性時序規則（${(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}%）顯著勝過小樣本純線性文字分類器（${(linkCv.macro_f1 * 100).toFixed(1)}%，McNemar ${fmtPValue(linkCv.baselines_and_mcnemar.trivial_rule_baseline.mcnemar_vs_proposed.exact_two_sided_p)}），印證結構化時序與醫療規則應作為首要把關，而病歷非結構化文字則應透過可追溯原文偏移的檢索與校準棄權機制輔助研究護理師覆核。`
                : `Deterministic ablation and leak-free paired tests reveal two core design findings: (1) while WHO ATC standardization alone improves unit spec pass rates from 14/80 to 54/80, failing to separate dose titrations and PRN/STAT orders degrades carry-over MAE to 2.85 days—requiring a setting-aware state machine and exact calendar math (0.00d MAE, 150/150 Python↔TS contract parity); and (2) on AE/MH/Prophylaxis linkage, a 2-line deterministic temporal rule (${(linkCv.baselines_and_mcnemar.trivial_rule_baseline.macro_f1 * 100).toFixed(1)}%) significantly outperforms a small-corpus linear classifier (${(linkCv.macro_f1 * 100).toFixed(1)}%, McNemar ${fmtPValue(linkCv.baselines_and_mcnemar.trivial_rule_baseline.mcnemar_vs_proposed.exact_two_sided_p)}), motivating deterministic rules as primary guardrails paired with traceable chart retrieval and abstention.`}
            </p>

            <p>
              <strong className="text-slate-900">
                {lang === "zh" ? "研究限制與外部驗證邊界（誠實揭露）：" : "Limitations & External Validation Scope: "}
              </strong>
              {lang === "zh"
                ? `本研究明確揭露四項現階段限制：(1) 尚未納入真實世界受管制病歷佇列——目前公開頁面之所有測試案例與基準數據皆為全合成模擬歷程與標準契約測試（零真實病患資料）；待取得機構授權之去識別化電子病歷資料庫（如具 PhysioNet 資格審查之公開重症資料庫，或通過 IRB 審查之台灣醫院門住診中英病歷）後，再執行完整外部驗證；(2) 詞彙涵蓋範圍——本原型離線詞庫涵蓋 77 類常見臨床試驗併用藥（含 RxCUI 與繁中別名），正式院內落地須對接衛福部健保十碼藥品代碼（NHI Drug Code）至 WHO Drug / MedDRA 完整詞彙服務；(3) 輕量線性 NLP 下界——10 類用藥原因（CMINDC）於唯一範本 Nested 5-Fold Macro-F1 為 ${(indCv.macro_f1 * 100).toFixed(1)}%（[${(indCv.macro_f1_95ci[0] * 100).toFixed(1)}%, ${(indCv.macro_f1_95ci[1] * 100).toFixed(1)}%]），顯示純詞袋／字元模型無法獨立處理複雜跨句敘述，須搭配原文句證據檢索（Verifiable Clinical RAG）與人工覆核；(4) 法規邊界——本前端系統定位為研究護理師草稿整理原型（Client-Side Prototype），所有 AE/SAE 與 CTCAE 醫療裁定依法歸屬 PI／Sub-I，正式臨床試驗導入前須整合後端不可竄改稽核儲存與院內 SSO。`
                : `Four current limitations are explicitly disclosed: (1) Synthetic evaluation scope—all built-in scenarios and reported benchmarks in this public prototype are synthetic longitudinal specs and contract suites (zero real patient data); external validation on credentialed de-identified EHR cohorts and IRB-approved Taiwan hospital bilingual notes is planned as future work; (2) Formulary scope—the offline SSOT covers 77 curated trial ConMed families and requires Taiwan NHI 10-digit drug code and WHO Drug / MedDRA terminology integration for hospital-wide coverage; (3) Linear NLP lower bound—10-class CMINDC Nested 5-Fold F1 is ${(indCv.macro_f1 * 100).toFixed(1)}% [${(indCv.macro_f1_95ci[0] * 100).toFixed(1)}%, ${(indCv.macro_f1_95ci[1] * 100).toFixed(1)}%], motivating Verifiable Clinical RAG with span citations and abstention; and (4) Regulatory scope—this client-side prototype assists CRN draft preparation only and requires PI/Sub-I medical sign-off and validated server-side audit storage prior to clinical deployment.`}
            </p>

            <p>
              <strong className="text-slate-900">
                {lang === "zh" ? "後續研究與工程規劃：" : "Next Research & Engineering Steps: "}
              </strong>
              {lang === "zh"
                ? "後續將朝三個方向推進：(1) 建置零 API 本機雙庫 BM25 Verifiable Clinical RAG 與三重棄權閘門，讓每一筆建議同步回指 SOAP 病歷原文精確起訖偏移與對應 Protocol／CTCAE 條文；(2) 建立無送分關鍵字之雙語 OOD 基準與校準評估（ECE、Risk-Coverage / AURC、Citation Faithfulness）；(3) 待取得合法授權資料與 IRB 核准後，於真實院內中英病歷上進行外部驗證與研究護理師前瞻性交叉人因評估。"
                : "Next phases focus on: (1) zero-API dual-store BM25 Verifiable Clinical RAG with exact [char_start, char_end] SOAP span grounding and triple abstention gating; (2) an unbiased bilingual OOD benchmark reporting calibration (ECE), Risk-Coverage / AURC, and Citation Faithfulness; and (3) prospective external validation on credentialed EHR cohorts and IRB-approved Taiwan hospital notes alongside a CRN crossover usability study."}
            </p>
          </div>
        </div>

        {/* 4. Taiwan Hospital TW Core FHIR Live Validator & SMART on FHIR Launch Console */}
        <TaiwanFhirDeploymentPreview lang={lang} />
      </div>
    </section>
  );
};
