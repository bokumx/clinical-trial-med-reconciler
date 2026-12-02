# ConMed-Reconciler — Consolidated Experimental Validation & Audit Report（統整實驗驗證與系統審計報告）

> **Last Updated**: 2026-12-02 (UTC+8)  
> **Machine-Readable Source**: [`web/src/data/evaluationResults.json`](../web/src/data/evaluationResults.json)  
> **PhysioNet DUA Governance**: 100% offline local streaming from credentialed PhysioNet / OHDSI archives. **Zero PHI, zero raw patient rows, zero `subject_id`/`hadm_id`/`stay_id`, and zero clinical note text** are stored or published in this repository. All figures below are anonymous aggregate statistics.

---

## 1. Study Overview & Dataset Versions（研究架構與資料版本）

| Component | Source / Version | Role in Study | Governance |
| :--- | :--- | :--- | :--- |
| **Inpatient EHR** | `MIMIC-IV v3.1` (`364,627` patients) | Real-world CPOE, Pharmacy, ADT transfers & independent bedside eMAR | Local streaming only (excluded via `.gitignore`) |
| **Terminology Standard** | `OHDSI Athena OMOP v5` (`NDC 20260823`, `RxNorm 20260601`, `ATC 2026-02-01`, `ICD10CM FY2027`, `ICD9CM v32`) | Multi-ingredient NDC → RxNorm → route-aware WHO ATC standardization | Local streaming only |
| **Emergency Dept** | `MIMIC-IV-ED v2.2` | ED Pyxis dispenses & home `medrecon` → inpatient admission reconciliation | Local streaming only |
| **Clinical Notes** | `MIMIC-IV-Note v2.2` | Structural audit of discharge note coverage, sections & explicit negation prevalence | Local streaming only |
| **Rule Unit Specs** | `ml_pipeline/benchmark_80_cases.json` (`n = 80`) | Zero-parameter deterministic rule specification verification | 100% synthetic |
| **Offline Bilingual NLP** | `web/src/data/nlpModelWeights.json` (`267.8 KB`) | Client-side `char_wb (2–4)` TF-IDF + L2 Logistic Regression with NegEx v2 | 100% synthetic templates, zero API key |

---

## 2. Table 1A — 1,000,000-Row Prescription Terminology Audit（詞彙標準化百萬筆審計）

Scanned the first **`1,000,000`** rows of `hosp/prescriptions.csv.gz` (**`825,911`** `MAIN` medication prescriptions; `5,758 / 5,954` target cohort NDCs mapped via Athena with native 9-digit and 11-digit NDC support):

| Standardization Layer | `MAIN` Coverage | Quality & Scope Audit |
| :--- | :---: | :--- |
| Local Offline Dictionary (`79` curated drug families) | `42.00%` | Free-text ASCII word-boundary match · **0** known 5-class substring miscoding regressions |
| **OHDSI Athena OMOP v5 — RxNorm Ingredient** | **`92.85%`** | US NDC lookup (`97.89%` of valid NDCs) · Preserves **`5.05%`** (`38,726`) multi-ingredient combos |
| **OHDSI Athena OMOP v5 — WHO ATC** | **`91.48%`** | RxNorm → WHO ATC with exact-token route-aware selection (ophthalmic vs. topical vs. systemic) |

> **Transportability Note**: Free-text dictionary matching and US NDC structural lookup are distinct tasks. For Taiwan hospital deployment, backend terminology services map **Taiwan NHI 10-digit drug codes（健保十碼藥品代碼）** to WHO ATC / RxNorm in place of US NDC.

---

## 3. Table 1B — Zero-Overlap Temporal Split & Cross-Module Shift（2008–2022 時間切分與覆蓋漂移）

Partitioned all **`364,627`** MIMIC-IV v3.1 patients strictly by `anchor_year_group` with **`0` subject overlap** (`Train 2008–2016`: `249,513`; `Val 2017–2019`: `65,941`; `Test 2020–2022`: `49,173`), sampling a multi-transfer inpatient cohort (`n = 854` subjects, `2,073` admissions):

| Temporal Window (Split) | Multi-Transfer Cohort `n` | ICD-10 Coding | Bedside eMAR Coverage | MIMIC-IV-Note v2.2 Coverage |
| :--- | :---: | :---: | :---: | :---: |
| `2008–2016` (Train) | `287` | `39.2%` | `45.3%` | `65.2%` |
| `2017–2019` (Validation) | `292` | `100.0%` | `96.6%` | `63.3%` |
| **`2020–2022` (Held-Out Test)** | **`275`** | **`100.0%`** | **`98.4%`** | **`0.0%`** |

### Cross-Module Linkage Audits
- **MIMIC-IV-ED v2.2 Admission Medication Reconciliation**: `30.7%` (`637 / 2,073`) of cohort admissions entered through the ED (`531` stays with `3,823` Pyxis dispenses; `497` stays with `5,063` home `medrecon` rows). Linking standardized ED home `medrecon` ingredients to inpatient orders via Athena across `397` stays (`3,246` home-ingredient pairs) revealed **`64.7%` continued inpatient vs. `35.3%` held or discrepant upon admission**.
- **MIMIC-IV-Note v2.2 Structural Audit**: Across `1,006` unique cohort admission discharge summaries (`48.5%` overall, `0.0%` in 2020–2022), median length is **`9,996` characters**, **`98.1%`** contain a `Discharge Medications` section, **`88.2%`** contain a `Brief Hospital Course` section, and **`85.0%`** contain explicit clinical negation cues.

---

## 4. Table 1C — Admission-Level (`hadm_id`) Non-Circular CPOE vs. Independent Bedside eMAR Study（住院層級無循環實測）

To eliminate (1) circular eMAR self-evaluation, (2) pre-eMAR 2008–2016 historical admission contamination, and (3) cross-readmission $O(K^2)$ true-negative inflation in Cohen's $\kappa$, bedside eMAR serves strictly as an **independent held-out reference standard** on **eMAR-verified admissions only** (**`n = 684` subjects, `1,273` admissions, `9,059` inpatient patient-days**), evaluated on a **per-admission (`hadm_id`) drug-day grid** with **1,000× patient-cluster Bootstrap 95% CIs**:

| Pipeline Stage (Fixed `1,273` eMAR Admissions, `n = 684`, `9,059` Pt-Days) | Alerts / 100 Pt-D `[95% CI]` | EDC / 100 Pt-D | Ghost % | Drug-Day Sens / PPV | Drug-Day F1 · Adm $\kappa$ `[95% CI]` | All ts-FP / Dup-Window FP `[95% CI]` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Stage A: CPOE Only (Naive Carry-Over, Raw Transfers) | `296.1` `[274.6, 318.2]` | `397.4` | `0.34%` | `98.9% / 49.4%` | `65.9% · 0.379` `[0.355, 0.401]` | `89.7%` `[89.0, 90.4]` |
| Stage B: + Athena (Multi-Ingr NDC→ATC) & Pharmacy | `188.8` `[175.9, 202.7]` | `336.7` | `0.11%` | `98.5% / 61.7%` | `75.8% · 0.584` `[0.566, 0.601]` | `92.7%` `[91.9, 93.5]` |
| **Stage C: + Fixed ADT & Inpatient State Machine (CPOE)** | **`188.7` `[175.9, 202.6]`** | **`489.8`** | **`0.09%`** | **`98.5% / 61.6%`** | **`75.8% · 0.584` `[0.566, 0.601]`** | **`91.8%` / Dup-Win `76.8%` `[74.9, 78.6]`** |
| *Reference: Bedside eMAR-Defined Exposure (Workload Only)* | *`71.6` `[65.0, 78.8]`* | *`354.0`* | *`0.10%`* | *N/A (Ref)* | *Reference Standard (No Self-Eval)* | *N/A (Ref)* |
| *Sensitivity: 2020–2022 Held-Out Test Stage C (`440` stays, `n = 275`, `3,681` Pt-D)* | *`198.4` (eMAR `80.1`)* | *`479.7`* | *`0.00%`* | *`98.7% / 62.3%`* | *`76.4% · 0.608` `[0.583, 0.631]`* | *`91.3%` / Dup-Win `74.8%` `[72.2, 78.1]`* |

### Key Non-Circular Findings
1. **Substantial CPOE-Only Gain (Zero eMAR Input)**: Stage A → C reduces alert density by **`-36.3%`** (`296.1 → 188.7` / 100 pt-days), lowers post-discharge ghost EDC rows to **`0.09%`** (**`0.00%`** in 2020–2022), eliminates **`26,805` erroneous inpatient carry-overs (`→ 0`)**, lifts bed-transfer duplicate detection **`27.0×`** (`16 → 432`), increases independent drug-day PPV from `49.4% → 61.6%` (per-admission $\kappa$: `0.379 → 0.584`, **`+0.205`**), and preserves sensitivity (`98.50% → 98.46%`) via short inpatient bridge tail restoration.
2. **Intentional SDTM Splitting Tradeoff (Stage B → C EDC Rows)**: EDC proposals per 100 patient-days increase (`336.7 → 489.8`) because Stage C properly separates `4,681` dose/route titrations and `8,654` PRN/STAT orders into distinct CDISC SDTM `CM` rows rather than naively collapsing distinct regimens.
3. **Stratified Duplicate-Only Dosing-Window Audit**: Isolating pure duplicate alerts (`n = 3,757`: `432` `ER_TO_WARD_DUPLICATE` + `3,325` `DUPLICATE_ORDER`, excluding titrations and PRN/STAT) and checking bedside eMAR overlap within each drug's pharmacological dosing interval still yields **`76.8%` `[74.9%, 78.6%]` false duplicate alerts** (`23.2%` true dosing-window overlap; all-alert strict timestamp FP `91.8%` vs. `68.2%` calendar-day — a `23.6`-pp same-day transition granularity artifact).
4. **2020–2022 Held-Out Test Replication**: Modern admissions (`100%` ICD-10, `98.4%` eMAR) replicate and strengthen every finding: Stage C PPV `62.3%`, per-admission $\kappa$ `0.608 [0.583, 0.631]`, `0.00%` ghost rows, `-35.2%` alert density reduction vs. Stage A, duplicate dosing-window FP `74.8%`, and eMAR operational reference `80.1` alerts / 100 pt-days.

---

## 5. Tables 2 & 3 — Deterministic Rule Unit Specification Verification（80 組確定性規則單元規格）

Zero-parameter deterministic temporal rules verified across 6 clinical scenarios (`n = 80` synthetic specifications; no statistical split generalization claimed):

| Rule Configuration | Specs Passed | Strict F1 | Leftover MAE |
| :--- | :---: | :---: | :---: |
| Baseline 1: Raw String Overlap | `14 / 80` (`17.5%`) | `19.0%` | `2.27 d` |
| Baseline 2: WHO ATC Overlap Only | `54 / 80` (`67.5%`) | `68.3%` | `2.85 d` |
| **Proposed: Full Deterministic Rules (Ours)** | **`80 / 80` (`100.0%`)** | **`100.0%`** | **`0.00 d`** |

- **Cross-Month Calendar Stress Test (`n = 26` early-refill cases)**: Deterministic calendar engine `0.00 d` MAE vs. uniform 30-day heuristic `0.50 d` MAE vs. no-carryover baseline `5.88 d` MAE.

---

## 6. Table 4 — Leak-Free Local Bilingual NLP & Exact McNemar Paired Tests（無洩漏雙語小模型）

Trained with train/serve-aligned NegEx v2 (`char_wb` 2–4 grams, `max_df=0.85`, L2 Logistic Regression, exported to `267.8 KB` JSON) and evaluated via unique-template Nested 5-Fold CV (`0` template overlap), 1,000× Bootstrap 95% CIs, and log-space Exact Two-Sided McNemar paired tests:

| Task | `char_wb` Nested 5-Fold Macro-F1 `[95% CI]` | Paired Baseline Comparisons | Exact McNemar Test & Interpretation |
| :--- | :---: | :--- | :--- |
| **Indication (10-class `CMINDC`, `n = 160`)** | **`60.1%`** `[52.1%, 66.8%]` (Test `65.4%`, E2E `87.5%`) | Word-TFIDF `43.2%` · Majority `9.4%` | Beats Word-TFIDF **`p = 4.22e-05`** ($b=46, c=14$) & Majority `p < 0.0001`; validates char n-grams on unsegmented CJK/English while confirming ICD-10 + HITL remain required |
| **AE / MH / Prophylaxis (`n = 66`)** | **`76.5%`** `[64.9%, 87.4%]` (Test `89.6%`, E2E `100.0%`) | **2-Line Rule `94.0%`** `[87.5%, 98.7%]` · Word-TFIDF `71.5%` | **2-Line Rule significantly outperforms linear text model (`p = 0.0039`, $b=0, c=9$)** — direct statistical justification for structured Trial Day 1 + protocol rules as primary, with linear NLP strictly as an interpretable text-only lower bound |

---

## 7. Automated Engineering & Clinical Safety Verification（自動化與跨語言一致性驗證）

| Verification Suite | Scope | Result |
| :--- | :--- | :---: |
| **Python Unit & Regression Tests** (`ml_pipeline/test_engine.py`) | Drug safety (`5-ASA`, solo `HCTZ`, combos, route-aware `Dexamethasone`/`Ketoconazole`, `>=500mL` fluids), dose/freq (`1/2 顆`, `50 µg`, `ONCE DAILY`, `STAT THEN Q8H`), engine rules (0-day OPD merge, Rule 3 bridge tail, Rule 5 MPR, NaN/Inf), NegEx v2, leakage-free splits | **`24 / 24 PASS`** |
| **Cross-Language Fuzz Parity** (`Python` ↔ `TypeScript`) | 150 drug mappings + 100 dose parses + 80 frequency parses + 15 NegEx v2 cases + 200 randomized multi-order reconciliation patients | **`545 / 545 EXACT MATCHES`** |
| **Frontend P0 Clinical Safety Assertions** (`TypeScript`) | `emarContradicted` non-merge guard, undated FHIR `UNKNOWN` safety, composite `SpO2 85%` CTCAE Grade 3, Excel/ROC dates, Chinese `care_setting`, Case A/B clinical invariants | **`13 / 13 PASS`** |
| **Frontend Build & Compliance Scans** | `tsc -b && vite build`, API key scan, PhysioNet DUA raw-file scan, live offline browser E2E (`0` console errors, `0` external requests) | **100% PASS** |
