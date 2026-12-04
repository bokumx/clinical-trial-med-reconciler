import React from "react";
import { Lang, TRANSLATIONS } from "../i18n/translations";

interface Props {
  lang: Lang;
}

export const HeroAndProfileSection: React.FC<Props> = ({ lang }) => {
  const t = TRANSLATIONS[lang];

  return (
    <section id="overview" className="border-b border-slate-200 bg-white">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="max-w-4xl">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl sm:leading-snug">
            {t.heroTitle}
          </h1>

          <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-[15px]">{t.heroDesc}</p>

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

        {/* Minimal Horizontal Metrics Strip (100% Locally Reproducible, Zero External Claims) */}
        <div className="mt-10 grid grid-cols-2 gap-6 border-t border-slate-200 pt-6 lg:grid-cols-4">
          <div>
            <div className="text-xs text-slate-500">{t.kpiGoldenParity}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xl font-bold text-slate-900">150 / 150</span>
              <span className="text-xs text-slate-500">
                {lang === "zh" ? "Python ↔ TS 100% 一致" : "100% Python ↔ TS parity"}
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiTerminologySsot}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xl font-bold text-slate-900">77 + 2</span>
              <span className="text-xs text-slate-500">
                {lang === "zh" ? "NLM RxCUI · WHO ATC · PO≠NG" : "NLM RxCUI · WHO ATC · PO≠NG"}
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiSdtmRules}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xl font-bold text-slate-900">12 / 12 PASS</span>
              <span className="text-xs text-slate-500">
                {lang === "zh" ? "26 欄 CM + SUPPCM + RELREC" : "26-col CM + SUPPCM + RELREC"}
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiModelSize}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xl font-bold text-slate-900">267.8 KB</span>
              <span className="text-xs text-slate-500">
                {lang === "zh" ? "100% 瀏覽器離線 · 零 PHI" : "100% offline · zero PHI"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
