import React, { useState } from "react";
import { HeroAndProfileSection } from "./components/HeroAndProfileSection";
import { InteractiveWorkbench } from "./components/InteractiveWorkbench";
import { MethodologyAndEvalSection } from "./components/MethodologyAndEvalSection";
import { Lang, TRANSLATIONS } from "./i18n/translations";

export function App() {
  const [lang, setLang] = useState<Lang>("zh");
  const t = TRANSLATIONS[lang];

  return (
    <div className="min-h-screen bg-white text-slate-900">
      {/* Minimal Sticky Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-baseline gap-3">
            <span className="text-base font-bold tracking-tight text-slate-900">
              {t.brandTitle}
            </span>
            <span className="hidden text-xs text-slate-500 sm:inline">
              {t.brandSubtitle}
            </span>
          </div>

          <div className="flex items-center gap-6">
            <nav className="hidden items-center gap-5 text-xs font-medium text-slate-600 md:flex">
              <a href="#overview" className="hover:text-slate-900">
                {t.navOverview}
              </a>
              <a href="#workbench" className="hover:text-slate-900">
                {t.navWorkbench}
              </a>
              <a href="#methodology" className="hover:text-slate-900">
                {t.navMethodology}
              </a>
              <a href="#discussion" className="hover:text-slate-900">
                {t.navDiscussion}
              </a>
              <a href="#taiwan-deployment" className="hover:text-slate-900">
                {lang === "zh" ? "台灣醫院導入" : "TW FHIR"}
              </a>
            </nav>

            <button
              type="button"
              onClick={() => setLang((prev) => (prev === "zh" ? "en" : "zh"))}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-slate-400 hover:text-slate-900"
            >
              {lang === "zh" ? "English" : "繁體中文"}
            </button>
          </div>
        </div>
      </header>

      <main>
        <HeroAndProfileSection lang={lang} />
        <InteractiveWorkbench lang={lang} />
        <MethodologyAndEvalSection lang={lang} />
      </main>

      <footer className="border-t border-slate-200 bg-white py-8 text-center text-xs text-slate-500">
        <div className="mx-auto max-w-6xl px-4">
          <p className="text-slate-600">
            ConMed-Reconciler — Hybrid Neuro-Symbolic Clinical Trial Concomitant Medication Reconciliation Prototype
          </p>
          <p className="mt-1">
            {lang === "zh"
              ? "學術研究原型展示：內建案例均為合成模擬資料，不含真實病患個資；臨床正式應用前須經醫療機構與 IRB 審查驗證。"
              : "Academic research prototype: built-in scenarios are synthetic with zero PHI. Institutional and IRB validation is required prior to clinical deployment."}
          </p>
        </div>
      </footer>
    </div>
  );
}

export default App;
