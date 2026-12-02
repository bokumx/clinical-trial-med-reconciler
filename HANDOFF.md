# ConMed-Reconciler — Session Handoff Document

> **Last Updated**: 2026-12-02 (UTC+8)
> **Purpose**: Up-to-date project state, architecture, verified admission-level (`hadm_id`) non-circular real-world external validation metrics, and deployment readiness.
> **Project Root**: `C:\Users\Jason\.gemini\antigravity\scratch\conmed-reconciler-ai`

---

## 1. Project Mission & Target Audience
- **Application Goal**: Research software portfolio & live GitHub Pages demo (**ConMed-Reconciler**) for the user's **National Taiwan University Graduate Institute of Biomedical Electronics and Bioinformatics (台大生醫電資所, NTU BEBI)** graduate application.
- **Clinical Domain Problem**: Assists **Clinical Research Nurses (CRNs)** in reconciling unsorted EHR medication data into standardized **EDC Concomitant Medication (ConMed / Pharmaverse CDISC SDTM `CM`)** tables, resolving:
  - Bed-transfer duplicate orders (`轉床重複開藥`, e.g., ER → Ward 5A → Ward 8B, Ward 6C → CCU) with inpatient non-carryover state machine, short inpatient bridge tail preservation, and eMAR overlap contradiction safety guards
  - Outpatient early-refill overlapping days' supply carry-over (`重疊藥量順延`, exact union-span MPR and net stockpiling math reset on titration) + 0-day gap continuous OPD refill merging
  - Dose & route titration date truncation (`劑量調整分段`, e.g., `5mg → 10mg`, `PO → IV → PO`)
  - STAT / PRN clinical exceptions without PRN shadowing
  - Inpatient-to-discharge take-home prescription bridging (`出院帶藥銜接重疊`)
  - Two-tier WHO ATC / OHDSI Athena OMOP v5 standardization (`CMTRT` verbatim preserved + `CMDECOD` + `CMCLASCD`)
  - ICH-GCP separation of CRN draft confirmation vs. PI medical sign-off (advisory NCI-CTCAE v5.0 grading, Worsening MH TEAE escalation, decoupled ICH E2A hospitalization SAE alerts, protocol prohibited-med alerts)
  - Hardened **SMART on FHIR R4** OAuth 2.0 + PKCE (`S256`) EHR Launch client

---

## 2. Local Environment & Commands (Windows / PowerShell 5.1)
- **OS / Shell**: Windows, PowerShell 5.1 (**NEVER use `&&`**; always use `; if ($LASTEXITCODE -eq 0) { ... }`).
- **Python**: `Python 3.8.10` (`numpy`, `pandas`, `scikit-learn`, `scipy`).
- **Node.js / npm**: Portable install at `$env:LOCALAPPDATA\nodejs` (Node `v20.18.1` / npm `10.8.2`). Always prepend:
  ```powershell
  $env:PATH = "$env:LOCALAPPDATA\nodejs;$env:PATH"
  ```
- **Build & Test Command**:
  ```powershell
  $env:PATH = "$env:LOCALAPPDATA\nodejs;$env:PATH"; Set-Location "C:\Users\Jason\.gemini\antigravity\scratch\conmed-reconciler-ai\web"; npm run build; if ($LASTEXITCODE -eq 0) { Set-Location "C:\Users\Jason\.gemini\antigravity\scratch\conmed-reconciler-ai"; python -m unittest ml_pipeline/test_engine.py -v }
  ```
- **Local Databases (Outside Repo — NEVER Commit / NEVER Extract to Repo)**:
  - `C:\Users\Jason\Downloads\mimic-iv-3.1.zip`
  - `C:\Users\Jason\Downloads\vocabulary_download_v5_{f8d99b5d-6f36-48f3-8ccb-b18f2e7b02a9}_1796119465993.zip` (OHDSI Athena OMOP v5)
  - `C:\Users\Jason\Downloads\mimic-iv-ed-2.2.zip`
  - `C:\Users\Jason\Downloads\mimic-iv-note-deidentified-free-text-clinical-notes-2.2.zip`
  - `C:\Users\Jason\Downloads\pharmaversesdtm-main.zip` (referenced for CDISC SDTM `CM` schema)

---

## 3. Major P0/P1 Fixes & Methodological Upgrades Completed (Rounds 1–3 Final)
1. **Drug Dictionary, Route-Aware ATC & Dose/Frequency Parsers** (`ml_pipeline/drug_dictionary.py`, `web/src/data/drugDictionary.json`, `web/src/engine/reconciler.ts`):
   - **79 curated drug families** with 3-phase safety precedence: Phase 1 combos (supports dose-in-middle `Oxycodone 5mg / Acetaminophen 325mg`) → Phase 1.5 unmapped-combo guard (**never blocks solo `Hydrochlorothiazide`/`HCTZ`/`Dichlotride`**, catches `Losartan/HCTZ`, `Acetaminophen-Hydrocodone`, `Ticarcillin/Clavulanate`, Taiwan brands `脂脈優`/`可得安穩`/`維妥力`) → Phase 2 active drugs (`5-ASA` guarded against `ASPIRIN`; bare `"clavulanate"` removed; route-aware `Dexamethasone` ophthalmic `S01BA01` vs. oral `H02AB02` & `Ketoconazole` topical `D01AC08` vs. systemic `J02AB02`) → Phase 3 standalone small-volume flush/diluent exclusion (`Flush (10 mL)` & `100mL Diluent` excluded, `≥500 mL` resuscitation fluids retained).
   - `parse_dose()` / `parseDose()`: CJK/# fraction support (`1/2 顆`, `1/2 tablets → tab`, `1/2 #`), Unicode `µ`/`μ` microgram conversion (`50 µg → 0.05 mg`), `to`/tilde/en-dash ranges (`5 to 10 mg`, `5～10 mg`), combo doses (`875 mg/125 mg`), preserved `origValue`/`origUnit` for SDTM CT compliance.
   - `parse_frequency()` / `parseFrequency()`: chronic prose (`ONCE DAILY`, `ONCE WEEKLY`, `TWICE DAILY`, `1X/DAY`) parsed before `STAT`; `Q\d+H` before `OD` (`1 DROP OD Q4H → Q4H`); `QIDAC`/`QIDPC`; `STAT THEN Q8H` protected from 1-day truncation.
2. **Engine Parity, Clinical Safety, SMART FHIR & Workbench** (`ml_pipeline/reconciliation_engine.py`, `web/src/engine/reconciler.ts`, `smartFhirClient.ts`, `InteractiveWorkbench.tsx`, `MedicationTimeline.tsx`, `longitudinalCases.json`):
   - Verified across **24 Python unit tests (`24/24 PASS`)**, **545 randomized Python ↔ TypeScript cross-language fuzz cases (`545/545` exact matches)**, and **13 frontend P0 clinical assertions (`13/13 PASS`)**.
   - Fixed `emarContradicted` safety bug (never silently merges or claims `"eMAR verified"` when `prevLastMs >= currFirstMs`), fixed undated FHIR `"UNKNOWN"` diagnosis/ADT handling, fixed composite SpO2 regex (`Low UO 450 mL/24h · SpO2 85%`), fixed `finalSegCat` dead-code (`AE` precedes `MH`), added 0-day gap continuous OPD merge, Rule 3 short `≤3d` inpatient bridge tail preservation, exact union-span Rule 5 MPR, Excel slash (`2026/3/1`) & Taiwan ROC (`115/03/01`) date parsing, Chinese `care_setting` CSV mapping, neutral external protocol reset on CSV/FHIR load, synchronous `UNAPPROVE` audit logging, full Stage 4 inline editing with strict ISO-8601 date validation, SDTM CSV mutual exclusivity (`CMDOSE`/`CMDOSTXT`, `PO/NG → ORAL`, `CMLINK_CAT`), SMART FHIR `authorization_endpoint`/`token_endpoint` HTTPS allowlist, and timeline ghost-carryover suppression on titration.
   - Case A (`ORD-11` eMAR `doses_given: 2`, sorted `ADT-02/03`, `ORD-22` `100mL Diluent`) and Case B (`ORD-B10` Lasix CCU `IV 40mg BID` → Discharge `PO`, clean diagnosis labels) polished for full clinical realism.
3. **Admission-Level (`hadm_id`) Non-Circular External Validation & Aligned NLP** (`ml_pipeline/run_mimic_external_validation.py`, `ml_pipeline/train_small_nlp_model.py`, `ml_pipeline/generate_benchmark_and_eval.py`):
   - Upgraded MIMIC-IV external validation to **eMAR-verified admissions (`hadm_id`) only** (`684` subjects, `1,273` admissions, `9,059` pt-days) with **per-admission (`hadm_id`) Cohen's $\kappa$ grid** (eliminating pre-eMAR 2008–2016 admission contamination & $O(K^2)$ readmission TN inflation), **stratified duplicate-only dosing-window alert audit**, **2020–2022 held-out Test stratified replication**, native 9-digit Athena NDC lookup, exact-token route-aware ATC selection, and strict eMAR `is_admin` filtering.
   - Aligned NegEx v2 across train/CV/inference (`max_features=2200/1200, max_df=0.85`, log-space `math.lgamma` Exact McNemar test, zero random header-prefix pollution), exported `267.8 KB` `nlpModelWeights.json`.

---

## 4. Verified Experimental Results (`web/src/data/evaluationResults.json`)
- **Admission-Level Non-Circular Real-World External Validation (`ml_pipeline/run_mimic_external_validation.py`, 100% DUA-Compliant Offline Streaming, `1,044.7s`)**:
  - **MIMIC-IV v3.1 Temporal Population**: `364,627` patients (`2008–2016`: `249,513` / `2017–2019`: `65,941` / `2020–2022`: `49,173`; `0` overlap); multi-transfer cohort `n = 854` (`287/292/275`, `2,073` stays); fixed eMAR-verified admissions cohort **`n = 684` subjects, `1,273` admissions, `9,059` inpatient patient-days** (`2020–2022` Test subset: **`n = 275` subjects, `440` admissions, `3,681` pt-days**).
  - **1M-Row Terminology Audit**: 79-family local free-text dict `42.00%` MAIN (`0` known 5-class substring regressions) vs. OHDSI Athena OMOP v5 (`NDC 20260823 → RxNorm 20260601 → ATC 2026-02-01`, US NDC lookup) **`92.85%`** RxNorm (`97.89%` of valid NDCs), **`91.48%`** route-aware WHO ATC, **`5.05%`** (`38,726`) multi-ingredient combos preserved.
  - **Admission-Level Non-Circular CPOE vs. Independent Bedside eMAR Study (`1,273` admissions, `n = 684`, `9,059` Pt-Days, Per-Admission $\kappa$ Grid, 1,000× Cluster Bootstrap 95% CIs)**:
    - Stage A (CPOE Naive): Alerts/100 Pt-D `296.1` `[274.6, 318.2]`, EDC `397.4`, Ghost `0.34%`, Drug-Day Sens `98.9%` / PPV `49.4%` / F1 `65.9%` / $\kappa$ `0.379` `[0.355, 0.401]`, All-Alert Timestamp FP `89.7%` `[89.0, 90.4]`.
    - Stage B (+Athena Multi-Ingr + Pharmacy): Alerts/100 Pt-D `188.8` `[175.9, 202.7]`, EDC `336.7`, Ghost `0.11%`, Drug-Day Sens `98.5%` / PPV `61.7%` / F1 `75.8%` / $\kappa$ `0.584` `[0.566, 0.601]`, All-Alert Timestamp FP `92.7%` `[91.9, 93.5]`.
    - Stage C (+Fixed ADT + Inpatient State Machine, CPOE-Only): Alerts/100 Pt-D `188.7` `[175.9, 202.6]` (`-36.3%`), EDC `489.8` (SDTM titration/PRN split tradeoff), Ghost `0.09%`, Drug-Day Sens `98.5%` (`98.46%`) / PPV `61.6%` / F1 `75.8%` / $\kappa$ `0.584` `[0.566, 0.601]`, All-Alert Timestamp FP `91.8%` `[91.0, 92.7]` (Calendar-Day `68.2%`), **Duplicate-Only (`n = 3,757`) Dosing-Window FP `76.8%` `[74.9, 78.6]`** (`23.2%` true dosing-window overlap), erroneous inpatient carry-over `26,805 → 0`, bed-transfer duplicates `16 → 432` (`27.0×`).
    - Reference: Bedside eMAR-Defined Exposure (Operational Workload Only, Zero Self-Eval): Alerts/100 Pt-D `71.6` `[65.0, 78.8]`, EDC `354.0`, Ghost `0.10%`, `drug_day_vs_independent_emar: null`, `alert_audit_vs_independent_emar: null`.
    - 2020–2022 Held-Out Test Window Stratified Sensitivity (`n = 275`, `440` stays, `3,681` pt-days): Stage C PPV `62.3%`, Sens `98.7%`, F1 `76.4%`, Per-Admission $\kappa$ `0.608` `[0.583, 0.631]`, Ghost `0.00%`, Dup-Only Dosing-Window FP `74.8%` `[72.2, 78.1]`, Alerts `198.4` (`-35.2%` vs. Stage A; eMAR Ref `80.1`).
  - **Cross-Module Audits**:
    - `MIMIC-IV-ED v2.2`: `30.7%` (`637 / 2,073`) ED stays (`3,823` Pyxis, `5,063` home `medrecon`); across `397` linked stays (`3,246` home ingredients), **`64.7%` continued inpatient vs. `35.3%` held or discrepant at admission**.
    - `MIMIC-IV-Note v2.2`: `65.2% → 63.3% → 0.0%` across `2008–2022` (`1,006` unique cohort admission notes, median `9,996` chars, `98.1%` Discharge Medications, `85.0%` explicit negation cues).
- **Deterministic Unit Verification & Leak-Free Bilingual NLP (`267.8 KB`)**:
  - 80 Synthetic Unit Specs: **`80/80` passed** (`100.0%` F1, `0.00d` MAE; Baseline 1 `14/80`, Baseline 2 `54/80`).
  - 10-class Indication (`n=160` unique): Nested 5-Fold F1 **`60.07%`** `[52.05%, 66.81%]` (Test `65.38%`, E2E `87.50%`) vs. Word-TF-IDF `43.20%` (McNemar `p = 4.22e-05`) & Majority `9.38%` (`p < 0.0001`).
  - 3-class Linkage (`n=66` unique): Nested 5-Fold F1 **`76.54%`** `[64.87%, 87.41%]` (Test `89.63%`, E2E `100.0%`) vs. Trivial 2-Line Rule **`93.95%`** (McNemar **`p = 0.0039`**, $b=0, c=9$ — rule significantly outperforms linear text model; E2E `100.0%`, `p = 1.0`) & Word-TF-IDF `71.50%` (`p = 0.50`).

---

## 5. Strict Constraints (Do NOT Regress)
- **Zero PHI / Zero MIMIC Data in Repo**: Protected by `.gitignore` (`*mimic*.csv.gz`, `*mimic*.zip`, `*athena*.zip`, `vocabulary_download_*`, etc.).
- **Zero API Keys / Zero External Network Requests**: 100% client-side offline operation (no BYOK, no external Google Fonts).
- **Banned Traditional Chinese Terms (0 hits required)**: NEVER use `縱貫`, `凌亂`, `暴露期`, `多來源`, `遞延`.
- **Visual Style**: Pure white minimal academic journal aesthetic (`bg-white`), crisp booktabs tables, zero green background washes, zero decorative icons.
