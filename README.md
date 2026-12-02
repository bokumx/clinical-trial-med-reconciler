# ConMed-Reconciler

> **Hybrid Neuro-Symbolic Clinical Trial Concomitant Medication (ConMed) Reconciliation & EDC Standardization System**  
> 輔助研究護理師（CRN / CRC）核對臨床試驗併用藥物時序衝突、院內藥名標準化（`CMTRT` → `CMDECOD` / WHO ATC / OHDSI Athena OMOP）與跨資料表病歷佐證之研究原型 —— 國立臺灣大學生醫電子與資訊學研究所（NTU BEBI）書審研究作品集。
>
> **Consolidated Reports & Data Artifacts**:  
> - Full Consolidated Validation Report: [`docs/EXPERIMENTAL_VALIDATION_REPORT.md`](docs/EXPERIMENTAL_VALIDATION_REPORT.md)  
> - Machine-Readable Anonymous Aggregate Results: [`web/src/data/evaluationResults.json`](web/src/data/evaluationResults.json)  
> - Technical Architecture & Handoff Summary: [`HANDOFF.md`](HANDOFF.md) · Deployment Guide: [`GITHUB_PAGES_SETUP.md`](GITHUB_PAGES_SETUP.md)

---

## Clinical Motivation（臨床痛點與研究動機）

In clinical trial data management, transcribing unsorted EHR medication orders into Electronic Data Capture (EDC / CDISC SDTM `CM`) forms requires reconciling four recurring failure modes:
1. **CPOE vs. Bedside eMAR Misclassification（純醫囑與實際給藥落差）**: On an admission-level (`hadm_id`) MIMIC-IV v3.1 independent eMAR-verified cohort (`n = 684` subjects, `1,273` admissions, `9,059` inpatient patient-days), naive CPOE drug-day PPV is only **`49.4%`** (`50.6%` unadministered over-exposure), and even after full CPOE cleaning (Stage C) and isolating duplicate-only alerts (`n = 3,757`, excluding dose titrations and PRN/STAT), **`76.8%`** (95% CI `[74.9%, 78.6%]`) never overlapped concurrently at the bedside even under a pharmacological dosing-interval window (`91.8%` all-alert exact timestamp non-overlap).
2. **Bed-Transfer Duplicates & Inpatient Non-Carryover（轉床重複開藥與住院狀態機）**: Transfers across ER → Ward → ICU generate cross-brand duplicates (`Panadol` vs. `Scanol`, `Augmentin` 5A→8B) that must **not** trigger outpatient carry-over (which would otherwise fabricate post-discharge ghost EDC spans), while preserving resumed standing-order tails after short (`≤3d`) inpatient bridges and blocking silent merges whenever bedside eMAR timestamps contradict transfer discontinuation.
3. **Outpatient Early Refill Carry-over & Dose Titration（門診提早回診藥量順延與調藥分段）**: Chronic outpatient refills returning early require exact calendar-arithmetic union-span MPR and net stockpiling carry-over (`0.00d` MAE), 0-day gap continuous refills merge cleanly into a single ongoing segment, and mid-supply dose or route transitions (`5mg → 10mg`, `IV → PO`) truncate `CMENDTC` and reset accumulated leftover supply.
4. **Source Data Verification, ICH-GCP Separation & Terminology Safety（ALCOA+ 可追溯與詞彙防誤配）**: Preserves verbatim order names (`CMTRT`) alongside standardized ingredients (`CMDECOD` / WHO ATC), strictly separates CRN draft confirmation from PI medical sign-off (advisory CTCAE v5.0 grading, decoupled ICH E2A hospitalization SAE alerts), and enforces 3-phase precedence, route-aware ATC selection (`Dexamethasone` ophthalmic vs. oral; `Ketoconazole` topical `D01AC08` vs. systemic `J02AB02`), and strict word-boundary guards (`5-ASA` != `ASPIRIN`, solo `HCTZ` mapped while unmapped combos stay `UNMAPPED`, `≥500 mL` resuscitation fluids preserved).

---

## Architecture: Hybrid Neuro-Symbolic（混合神經符號架構）

- **Layer 1 — Two-Tier Terminology Standardization** (`ml_pipeline/drug_dictionary.py` & `ml_pipeline/run_mimic_external_validation.py`):
  - **Offline Browser Dictionary**: **79 curated drug families** (including fixed-dose combos & strong CYP3A4 inhibitors) with 3-phase safety precedence (combos & unmapped-combo guard → active drugs → standalone small-volume diluent/flush exclusions), route-aware ATC routing, and strict ASCII word-boundary guards (**0** known 5-class substring regressions across 1,000,000 MIMIC-IV prescriptions; `42.00%` free-text `MAIN` coverage).
  - **Offline OHDSI Athena OMOP v5 Pipeline**: Streams `NDC 20260823 → RxNorm 20260601 → WHO ATC 2026-02-01` directly from local Athena archives (preserving native 9-digit and 11-digit NDCs, exact-token route matching, `5,758 / 5,954` target NDCs mapped), achieving **`92.85%`** RxNorm (`97.89%` of valid NDCs) and **`91.48%`** route-aware WHO ATC coverage while preserving **`5.05%`** (`38,726`) multi-ingredient combination products. *(Note: US NDC lookup and free-text matching are distinct tasks; Taiwan hospital deployment bridges **NHI 10-digit drug codes** to WHO ATC/RxNorm.)*
- **Layer 2 — Setting-Aware Deterministic Temporal Engine** (`ml_pipeline/reconciliation_engine.py` & `web/src/engine/reconciler.ts`):
  - Core temporal rules (Rule 1–5), drug standardization, dose/frequency parsers (`1/2 顆`, `50 µg`/`μg`, `5 to 10 mg`, `ONCE DAILY`, `STAT THEN Q8H`, `QIDAC`), and bilingual NegEx v2 verified across **24 Python unit tests (`24/24 PASS`)**, **545 randomized Python ↔ TypeScript cross-language fuzz cases (`545/545` exact matches)**, and **13 frontend P0 clinical assertions (`13/13 PASS`)**.
  - Separates outpatient net carry-over from inpatient non-carryover (`ER / WARD / ICU`), preserves blank routes (`""`), handles ISO-8601 partial dates (`2020`, `2020-04`), Excel slash dates (`2026/3/1`), and Taiwan ROC dates (`115/03/01`), checks dose + frequency + route transitions with cross-unit guards, blocks silent merges on eMAR overlap contradictions, detects decoupled ICH E2A hospitalization SAE alerts, and emits **zero fabricated ADT/eMAR citations**.
- **Layer 3 — Leak-Free Lightweight Bilingual NLP Lower-Bound Model** (`ml_pipeline/train_small_nlp_model.py` & `web/src/engine/localNlpModel.ts`):
  - `char_wb` (2–4 gram, `max_df=0.85`) TF-IDF + L2 Logistic Regression with **train/serve-aligned NegEx v2 bilingual negation scrubbing** (English comma ROS lists, `non-febrile`/`afebrile`/`Fever (-)`, Chinese half-width comma/vital terminators, pseudo-negation protection for `無效`/`無法入睡`/`無力`), exported to **267.8 KB JSON** (`web/src/data/nlpModelWeights.json`) running 100% offline in the browser (**zero API keys, zero external network calls**).
- **Layer 4 — HITL Workbench & CDISC / FHIR Exports** (`web/src/components/InteractiveWorkbench.tsx`):
  - Strict single-patient CSV isolation (Big5/UTF-8 auto-fallback, Chinese `care_setting` parsing, masked subject selector, immediate SOAP note & neutral protocol config reset on external CSV/FHIR load), read-only default SOAP notes (optional sandbox unlock), immutable `row_key` override persistence with synchronous `UNAPPROVE` audit logging on global rule changes, full Stage 4 inline editing (`CMDECOD`, `ATC`, dose, frequency, route, validated ISO-8601 dates), Pharmaverse-aligned **CDISC SDTM `CM` CSV** (strict `CMDOSE`/`CMDOSTXT` mutual exclusivity, `PO/NG → ORAL`, `CMLINK_CAT`, formula-injection escaping), **FHIR R4 `MedicationStatement` JSON**, and hardened **SMART on FHIR R4** OAuth 2.0 + PKCE client (HTTPS allowlist across `iss`, `authorization_endpoint`, and `token_endpoint`; `completed` vs. `not-done` eMAR aggregation).

---

## Real-World External Validation: Admission-Level Non-Circular CPOE vs. Independent Bedside eMAR（住院層級無循環外部驗證）

Conducted **100% locally offline** via direct streaming from local archives under strict PhysioNet DUA governance (zero raw patient rows, `subject_id`/`hadm_id`, or note text stored or exported). Across **364,627** MIMIC-IV v3.1 patients partitioned by `anchor_year_group` (`2008–2016` Train `249,513` / `2017–2019` Val `65,941` / `2020–2022` Held-out Test `49,173`; **`0` subject overlap**), we audited **1,000,000 prescriptions** and restricted the non-circular reference study strictly to **eMAR-verified admissions (`n = 684` subjects, `1,273` admissions, `9,059` inpatient patient-days)** using a **per-admission (`hadm_id`) Cohen's $\kappa$ grid** (eliminating pre-eMAR 2008–2016 admission contamination and cross-readmission $O(K^2)$ TN inflation; 1,000× patient-cluster Bootstrap 95% CIs):

| Pipeline Stage (Fixed `1,273` eMAR Admissions, `n = 684`, `9,059` Pt-Days) | Alerts / 100 Pt-D `[95% CI]` | EDC / 100 Pt-D | Ghost % | Drug-Day Sens / PPV | Drug-Day F1 · Adm $\kappa$ `[95% CI]` | All ts-FP / Dup-Window FP `[95% CI]` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Stage A: CPOE Only (Naive Carry-Over, Raw Transfers) | `296.1` `[275, 318]` | `397.4` | `0.34%` | `98.9% / 49.4%` | `65.9% · 0.379` `[0.35, 0.40]` | `89.7%` `[89.0, 90.4]` |
| Stage B: + Athena (Multi-Ingr NDC→ATC) & Pharmacy | `188.8` `[176, 203]` | `336.7` | `0.11%` | `98.5% / 61.7%` | `75.8% · 0.584` `[0.57, 0.60]` | `92.7%` `[91.9, 93.5]` |
| **Stage C: + Fixed ADT & Inpatient State Machine (CPOE)** | **`188.7` `[176, 203]`** | **`489.8`** | **`0.09%`** | **`98.5% / 61.6%`** | **`75.8% · 0.584` `[0.57, 0.60]`** | **`91.8%` / Dup-Win `76.8%` `[74.9, 78.6]`** |
| *Reference: Bedside eMAR-Defined Exposure (Workload Only)* | *`71.6` `[65, 79]`* | *`354.0`* | *`0.10%`* | *N/A (Ref)* | *Reference Standard (No Self-Eval)* | *N/A (Ref)* |
| *Sensitivity: 2020–2022 Held-Out Test Stage C (`440` stays, `n = 275`)* | *`198.4` (eMAR `80.1`)* | *`479.7`* | *`0.00%`* | *`98.7% / 62.3%`* | *`76.4% · 0.608` `[0.58, 0.63]`* | *`91.3%` / Dup-Win `74.8%` `[72.2, 78.1]`* |

- **Non-Circular CPOE Progress & Empirical Ceiling**: Stage A → C (zero eMAR input) cuts alerts/100 pt-days by **`-36.3%`**, reduces post-discharge ghost EDC rows to **`0.09%`** (`0.00%` in 2020–2022), eliminates `26,805` erroneous inpatient carry-overs (`→ 0`), lifts bed-transfer duplicate detection **`27.0×`** (`16 → 432`), raises drug-day PPV from `49.4% → 61.6%` (per-admission $\kappa$: `0.379 → 0.584`, **`+0.205`**), and preserves sensitivity (`98.50% → 98.46%`) via short inpatient bridge tail restoration. Stage B→C EDC rows/100 pt-days rise (`336.7 → 489.8`) as an intentional CDISC SDTM tradeoff separating `4,681` dose titrations and `8,654` PRN/STAT orders into distinct compliant dosing segments.
- **Stratified Duplicate-Only Dosing-Window Audit**: Isolating pure duplicate alerts (`n = 3,757`: `432` `ER_TO_WARD_DUPLICATE` + `3,325` `DUPLICATE_ORDER`, excluding titrations and PRN/STAT) and checking bedside eMAR overlap within each drug's pharmacological dosing interval still shows **`76.8%`** `[74.9%, 78.6%]` false duplicate alerts (`23.2%` true bedside dosing-window overlap; all-alert exact timestamp FP `91.8%` vs. `68.2%` calendar-day — a `23.6`-pp same-day transition granularity gap), confirming why inpatient ConMed reconciliation requires eMAR integration.
- **MIMIC-IV-ED v2.2 Admission Medication Reconciliation**: `30.7%` (`637 / 2,073`) of stays originated in the ED (`3,823` Pyxis dispenses, `5,063` home `medrecon` rows). Linking standardized ED home `medrecon` ingredients to inpatient orders via Athena (`397` stays, `3,246` home-ingredient pairs) shows **`64.7%` continued inpatient vs. `35.3%` held or discrepant at admission**.
- **Real-World Temporal Distribution Shift & Note Audit**: `ICD-10`: `39.2%` (`2008–2016`) → `100.0%` (`2017–2022`); `eMAR`: `45.3%` → `98.4%`; `MIMIC-IV-Note v2.2` discharge notes: `65.2%` → `63.3%` → **`0.0%` (`2020–2022`)** (`1,006` unique cohort admission notes, median `9,996` chars, `98.1%` Discharge Medications, `85.0%` explicit negation cues).

---

## Deterministic Rule Unit Verification & Leak-Free NLP Baselines（單元規格驗證與無洩漏小模型對照）

> **Scope Note**: The 80-case synthetic suite verifies zero-parameter deterministic rule specifications (`80/80` passed; no statistical Train/Val/Test split is claimed for rules). External generalization is evaluated on real MIMIC-IV v3.1 above.

| Rule Configuration (80 Synthetic Unit Specs) | Specs Passed | Strict F1 | Leftover MAE |
| :--- | :---: | :---: | :---: |
| Baseline 1: Raw String Overlap | `14 / 80` | `19.0%` | `2.27 d` |
| Baseline 2: WHO ATC Overlap Only | `54 / 80` | `68.3%` | `2.85 d` |
| **Proposed: Full Deterministic Rules (Ours)** | **`80 / 80`** | **`100.0%`** | **`0.00 d`** |

- **Leak-Free Local Bilingual NLP (Unique-Template Nested 5-Fold CV, Train/Serve-Aligned NegEx v2, 0 Overlap, Log-Space Exact Two-Sided McNemar Paired Tests)**:
  - **Indication (10-class `CMINDC`, `n = 160` unique templates)**: `char_wb (2–4, max_df=0.85)` Macro-F1 = **`60.1%`** (`95% CI [52.1%, 66.8%]`, Test `65.4%`, E2E `87.5%`) — significantly beats whitespace `word (1–2)` TF-IDF (**`43.2%`**, Exact McNemar `p = 4.22e-05`, $b=46, c=14$) and Majority baseline (`9.4%`, `p < 0.0001`), while confirming standalone linear text classification requires ICD-10 fusion + mandatory CRN/PI review.
  - **AE / MH / Prophylaxis Linkage (`n = 66` unique templates)**: `char_wb (2–4, max_df=0.85)` Macro-F1 = **`76.5%`** (`95% CI [64.9%, 87.4%]`, Test `89.6%`, E2E `100.0%`) vs. **Trivial 2-Line Rule Baseline** (`prior → MH; premed cues → PROPHYLAXIS; else → AE`) Macro-F1 = **`94.0%`** (`95% CI [87.5%, 98.7%]`) — the 2-line deterministic rule **significantly outperforms** pure small-corpus linear text classification (Exact McNemar **`p = 0.0039`**, $b=0, c=9$; `char_wb` vs. `word` TF-IDF `71.5%`, `p = 0.50`), providing direct statistical justification for deterministic Trial Day 1 + protocol rules as primary with the `267.8 KB` linear model serving strictly as an interpretable text-only lower bound.

### Reproduce Pipeline & Unit Tests
```bash
python ml_pipeline/generate_benchmark_and_eval.py
python -m unittest ml_pipeline/test_engine.py -v
# Optional (credentialed PhysioNet users with local zips only):
python ml_pipeline/run_mimic_external_validation.py \
  --mimic-zip /path/to/mimic-iv-3.1.zip \
  --athena-zip /path/to/athena_omop_v5.zip \
  --ed-zip /path/to/mimic-iv-ed-2.2.zip \
  --note-zip /path/to/mimic-iv-note-2.2.zip
```

### Run Web App Locally
```bash
cd web
npm install
npm run dev
```

---

## Privacy, DUA & Clinical Governance Statement（隱私、DUA 與臨床法規聲明）
- **100% Synthetic Repository Data / Zero MIMIC PHI**: All bundled web cases and synthetic specs are fabricated; zero PhysioNet MIMIC-IV rows, IDs, or note text exist in this repository (guarded by `.gitignore`).
- **Zero API Keys / 100% Offline Execution**: External cloud BYOK API inputs and external CDN font requests have been completely removed; all reconciliation and NLP inference run 100% offline in browser memory.
- **Research Prototype Scope**: Outputs are CRN draft preparation aids; all AE/non-AE determinations, CTCAE v5.0 grades, and SAE assessments require Investigator (PI/Sub-I) medical sign-off, and production clinical deployment requires backend 21 CFR Part 11 immutable audit storage.
