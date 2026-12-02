import React from "react";
import evalData from "../data/evaluationResults.json";
import { Lang, TRANSLATIONS } from "../i18n/translations";

interface Props {
  lang: Lang;
}

export const HeroAndProfileSection: React.FC<Props> = ({ lang }) => {
  const t = TRANSLATIONS[lang];
  const ext = evalData.mimic_iv_external_validation;
  const pop = ext.temporal_split_population;
  const cov = ext.terminology_coverage_1m_audit;
  const study = ext.cpoe_vs_independent_emar_study;
  const stageA = study.cpoe_stages[0];
  const stageC = study.cpoe_stages[2];

  const cohortN = pop.cohort_multi_transfer_subjects_with_rx;
  const refN = pop.fixed_emar_reference_subjects;
  const refAdms = pop.fixed_emar_reference_admissions;
  const athenaRxPct = cov.athena_rxnorm_main_coverage_pct;
  const athenaAtcPct = cov.athena_who_atc_main_coverage_pct;
  const comboPct = cov.athena_multi_ingredient_combo_pct;
  const kappaA = stageA.drug_day_vs_independent_emar?.cohens_kappa ?? 0.3785;
  const kappaC = stageC.drug_day_vs_independent_emar?.cohens_kappa ?? 0.5836;
  const ppvA = stageA.drug_day_vs_independent_emar?.ppv_pct ?? 49.42;
  const ppvC = stageC.drug_day_vs_independent_emar?.ppv_pct ?? 61.64;
  const dupWinFpC =
    stageC.alert_audit_vs_independent_emar?.duplicate_alerts_only?.dosing_window_false_overlap_pct ??
    76.79;

  return (
    <section id="overview" className="border-b border-slate-200 bg-white">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="max-w-4xl">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl sm:leading-snug">
            {t.heroTitle}
          </h1>

          <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-[15px]">
            {t.heroDesc}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <a
              href="#workbench"
              className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
            >
              {t.ctaTryDemo}
            </a>
            <a
              href="#methodology"
              className="rounded border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-400 hover:text-slate-900"
            >
              {t.ctaViewEval}
            </a>
          </div>
        </div>

        {/* Clean Minimal Horizontal Metrics Strip (Non-Circular External Validation & Architecture KPIs) */}
        <div className="mt-10 grid grid-cols-2 gap-6 border-t border-slate-200 pt-6 lg:grid-cols-4">
          <div>
            <div className="text-xs text-slate-500">{t.kpiExternalCohort}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xl font-bold text-slate-900">n = {cohortN}</span>
              <span className="text-xs text-slate-500">
                {lang === "zh"
                  ? `0 重疊 · ${refAdms.toLocaleString()} 次 eMAR 住院（${refN} 人參考）`
                  : `0 overlap · ${refAdms.toLocaleString()} eMAR stays (${refN} subj ref)`}
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiAthenaCoverage}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xl font-bold text-slate-900">
                {athenaRxPct.toFixed(2)}%
              </span>
              <span className="text-xs text-slate-500">
                {lang === "zh"
                  ? `RxNorm · ${athenaAtcPct.toFixed(2)}% ATC · ${comboPct.toFixed(2)}% 複方`
                  : `RxNorm · ${athenaAtcPct.toFixed(2)}% ATC · ${comboPct.toFixed(2)}% combos`}
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiEmarReduction}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xl font-bold text-slate-900">
                κ {kappaA.toFixed(2)} → {kappaC.toFixed(2)}
              </span>
              <span className="text-xs text-slate-500">
                {lang === "zh"
                  ? `PPV ${ppvA.toFixed(1)}%→${ppvC.toFixed(1)}% · 重複告警劑量窗偽重疊 ${dupWinFpC.toFixed(1)}%`
                  : `PPV ${ppvA.toFixed(1)}%→${ppvC.toFixed(1)}% · ${dupWinFpC.toFixed(1)}% dup window FP`}
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiModelSize}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xl font-bold text-slate-900">267.8 KB</span>
              <span className="text-xs text-slate-500">
                {lang === "zh" ? "100% 離線瀏覽器運算" : "100% offline browser"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
