# ConMed-Reconciler

**臨床試驗併用藥物時序核對與標準化系統（Hybrid Neuro-Symbolic Clinical Trial ConMed Reconciliation Prototype）**

[![CI](https://github.com/bokumx/clinical-trial-med-reconciler/actions/workflows/ci.yml/badge.svg)](https://github.com/bokumx/clinical-trial-med-reconciler/actions/workflows/ci.yml)
[![Deploy GitHub Pages](https://github.com/bokumx/clinical-trial-med-reconciler/actions/workflows/deploy.yml/badge.svg)](https://github.com/bokumx/clinical-trial-med-reconciler/actions/workflows/deploy.yml)

- **線上試用（GitHub Pages，100% 瀏覽器離線運行、零 API Key、零個資）**：[https://bokumx.github.io/clinical-trial-med-reconciler/](https://bokumx.github.io/clinical-trial-med-reconciler/)
- **完整驗證報告與方法學說明**：[docs/EXPERIMENTAL_VALIDATION_REPORT.md](docs/EXPERIMENTAL_VALIDATION_REPORT.md)

---

## 臨床問題背景

在臨床試驗資料管理中，研究護理師（CRN）須將分散於醫院資訊系統的醫囑（CPOE）、藥局調劑紀錄（Dispense）、轉床動態（ADT）、護理給藥紀錄（eMAR）、診斷與檢驗結果彙整至電子資料擷取系統（EDC / CDISC SDTM `CM`）。實務作業常見四項核心痛點：

1. **轉床重複開藥（Bed-Transfer Duplication）與住院狀態區隔**：受試者於急診、一般病房與加護病房轉床時（如 `ER → Ward 5A → Ward 8B`），常出現跨單位重複醫囑。住院端**不可**套用門診餘藥順延（避免產生出院後幽靈用藥期間），同時須在短期院內橋接後保留原常規尾段，且當 eMAR 時戳顯示兩筆醫囑確實重疊施打時必須攔截並警示。
2. **門診提早領藥之重疊藥量順延（Days' Supply Carry-over）與劑量調整分段**：門診慢性處方提早回診領藥時，須以精確日曆算術計算聯集用藥持有率（MPR）與淨餘藥順延天數（`0.00 d` MAE）；若發生劑量、頻次或途徑異動（如 `5 mg → 10 mg`、`IV → PO`），則須截斷前段 `CMENDTC`、餘藥歸零並拆分為獨立 SDTM 紀錄。
3. **跨系統詞彙異質性與安全護欄**：醫院開立常混用商品名、中英文別名、複合配方與不同途徑；系統須依 GCP ALCOA+ 原則保留原始醫囑藥名（`CMTRT`）並對應標準學名（`CMDECOD`）、NLM RxCUI 與 WHO ATC，同時防止子字串誤配（如 `5-ASA` 誤配為 `ASPIRIN`）、固定複方誤降單方與途徑混淆（正式區分 `PO ≠ NG`）。
4. **標準交換與合規檢核（HL7 FHIR R4 × TW Core IG × CDISC SDTM IG v3.4）**：臨床落地須同時滿足上游 FHIR R4 / 衛福部 TW Core IG 欄位驗證，以及下游完整 SDTM `CM` / `SUPPCM` / `RELREC` 與 Dataset-JSON v1.1 匯出規範。

---

## 系統架構（Phase 1 已完成）

本系統採 **混合神經符號（Hybrid Neuro-Symbolic）＋ 跨語言 Single Source of Truth（SSOT）** 架構：確定性日期算術、住院／門診狀態機與詞彙優先序由 Python（`conmed_engine/`）與 TypeScript（`web/src/domain/`）共用 `shared/` 規則並驗證 100% 輸出一致；非結構化中英病歷由 `267.8 KB` 本地端線性小模型提供白盒特徵權重輔助判讀，全程於瀏覽器離線運行。

```mermaid
flowchart LR
    subgraph Input["資料匯入層（本機離線／授權沙盒）"]
        I1["標準醫院 CSV（單一受試者隔離）"]
        I2["SMART on FHIR R4\n(EHR + Standalone Launch · 分頁白名單)"]
        I3["合成歷程個案\n(CPOE / Dispense / ADT / eMAR / ICD-10 / Lab / SOAP)"]
    end

    subgraph SSOT["跨語言單一事實來源 shared/"]
        S1["drug_catalog.v1.json\n77 類併用藥 (RxCUI + 繁中別名) + 2 類排除"]
        S2["lexicon_and_ct.v1.json\nCDISC CT · PO!=NG · 複方護欄 · NegEx v2"]
        S3["golden_reconciliation_suite.v1.json\n150 組跨語言黃金契約向量"]
    end

    subgraph Core["純無 I/O 核心引擎（conmed_engine ↔ web/src/domain）"]
        C1["詞彙標準化與分流\n(Exclude / MH / AE / Prophylaxis / Pending PI)"]
        C2["確定性時序重建狀態機\n(轉床 / 出院 / 調藥 / 餘藥順延 / eMAR 矛盾偵測)"]
        C3["本地雙語小模型 (267.8 KB)\nchar_wb TF-IDF + L2 LR + NegEx v2"]
    end

    subgraph Output["標準檢核與匯出層"]
        O1["TW Core FHIR R4 即時驗證器"]
        O2["CDISC SDTM IG v3.4\n26 欄 CM + SUPPCM (7 QNAM) + RELREC + Dataset-JSON v1.1"]
        O3["Mini Pinnacle 21\n12 條即時合規檢核 (12/12 PASS)"]
    end

    Input --> Core
    SSOT --> Core
    Core --> Output
```

![Deterministic Temporal Reconciliation Patterns](docs/figures/fig1_reconciliation_patterns.png)

*Figure 1. 四種核心臨床試驗併用藥物時序核對模式（轉床重複開藥、門診提早領藥順延、劑量調整分段、短期院內橋接尾段保留）。*

---

## 驗證基準與量化摘要（100% 可於本機重現、零真實個資）

### 1. 跨語言契約一致性與標準合規檢核

| 驗證面向 | 測試規模 | 結果 | 檢核腳本／模組 |
| :--- | :--- | :--- | :--- |
| **Python ↔ TypeScript 跨語言一致性** | 150 組黃金契約 + 4 位完整歷程病患 | **100.0% 一致（0 差異）** | `scripts/verify_cross_lang_parity.py` |
| **藥品詞彙 SSOT 與受控術語** | 77 類併用藥（100% NLM RxCUI + 繁中別名）+ 2 排除 | **PASS（`PO ≠ NG` 鎖定）** | `scripts/validate_shared_ssot.py` |
| **CDISC SDTM IG v3.4 合規** | 26 欄 `CM` + 7 QNAM `SUPPCM` + `RELREC` (`RELTYPE=""`) | **12/12 PASS（4/4 歷程全過）** | `web/src/domain/sdtm/sdtmValidator.ts` |
| **HL7 FHIR R4 × TW Core IG** | 8 類資源（含 `MedicationStatement`、`DocumentReference`） | **即時 R4 必填 + Must-Support 檢核** | `web/src/domain/fhir/twCoreValidator.ts` |
| **單元與前端整合測試** | Python `unittest` (24) + `Vitest` (170) | **194 / 194 PASS** | GitHub Actions CI 全自動執行 |

### 2. 確定性規則單元規格驗證（80 組合成規格）

| 規則配置 | 通過規格 | 嚴格 F1 | 餘藥 MAE |
| :--- | :---: | :---: | :---: |
| 對照組 1：純原始藥名字串重疊 | 14 / 80 | 19.0% | 2.27 d |
| 對照組 2：僅導入 WHO ATC 標準化（無臨床規則） | 54 / 80 | 68.3% | 2.85 d |
| **本系統：完整確定性規則狀態機 ＋ WHO ATC/RxNorm** | **80 / 80** | **100.0%** | **0.00 d** |

### 3. 無洩漏本地雙語小模型（Nested 5-Fold CV + 精確 McNemar 配對檢定）

| 評估任務（唯一範本 0 重疊） | char_wb 線性模型 Macro-F1 [95% CI] | 關鍵基線對照 | 精確 McNemar 檢定與架構啟示 |
| :--- | :---: | :---: | :--- |
| **用藥原因（10 類 `CMINDC`, $n=160$）** | **60.1%** `[52.1%, 66.8%]` | Word-TFIDF **43.2%** · 多數類 9.4% | $p < 0.0001$（驗證字元 n-gram 優於空白分詞，同時顯示純線性模型須搭配病歷原文檢索與 HITL） |
| **AE／MH／預防歸屬（3 類 Linkage, $n=66$）** | **76.5%** `[64.9%, 87.4%]` | **兩行確定性時序規則 94.0%** | $p = 0.0039$（確定性規則顯著勝過小樣本文字模型，直接佐證結構化規則優先、文字模型與檢索為輔之設計） |

---

## 專案目錄結構

```text
conmed-reconciler-ai/
├── shared/                              # 跨語言 Single Source of Truth（SSOT）
│   ├── terminology/
│   │   ├── drug_catalog.v1.json         # 77 類併用藥（含 NLM RxCUI 與繁中別名）+ 2 排除項
│   │   └── lexicon_and_ct.v1.json       # CDISC CT、PO != NG、複方護欄、NegEx v2
│   └── contracts/
│       └── golden_reconciliation_suite.v1.json  # 150 組跨語言黃金契約測試向量
├── conmed_engine/                       # 零第三方依賴 Python 核心套件（純 stdlib）
├── web/
│   └── src/
│       ├── domain/                      # 純無 I/O 商業邏輯（每檔 < 300 行）
│       │   ├── types/ terminology/ parsers/ triage/ reconciliation/
│       │   ├── sdtm/                    # 26 欄 CM + SUPPCM + RELREC + Dataset-JSON v1.1 + 12 條驗證器
│       │   └── fhir/                    # 零相依 HL7 FHIR R4 × TW Core IG 即時驗證器
│       ├── adapters/                    # CSV 轉接器、SMART on FHIR R4（分頁＋白名單＋Standalone）
│       ├── hooks/                       # 3 個原子 Hooks（Workspace Reducer / HITL / SMART Launch）
│       └── components/                  # 118 行純容器 InteractiveWorkbench + Stage 1–4 元件
├── scripts/
│   ├── validate_shared_ssot.py          # SSOT、金鑰與術語檢查
│   └── verify_cross_lang_parity.py      # Python ↔ TypeScript 150+4 一致性驗證
├── experiments/mimic_optional/          # 選用之離線研究腳本隔離區（不含任何資料，僅供日後具授權者選用）
└── .github/workflows/                   # 自動化 CI 與 GitHub Pages 部署
```

---

## 本機重現測試與啟動

```bash
# 1. SSOT 與術語檢核
python3 scripts/validate_shared_ssot.py

# 2. Python 單元測試（24 項）
python3 -m unittest ml_pipeline/test_engine.py -v

# 3. 前端 Vitest（170 項）與 TypeScript 正式建置
cd web && npm ci && npm test && npm run build && cd ..

# 4. Python ↔ TypeScript 跨語言一致性驗證（150 契約 + 4 位歷程案例）
python3 scripts/verify_cross_lang_parity.py

# 5. 啟動本地網頁介面
cd web && npm run dev
```

---

## 資料隱私、研究邊界與後續規劃

- **100% 合成示範資料、零個資（Zero PHI）**：本公開程式庫與線上展示頁**不含任何真實病患資料**，亦不含任何受管制臨床資料庫之原始檔案或統計輸出；所有案例皆為人工合成之標準測試歷程。待日後取得合法授權資料庫或 IRB 核准院內資料後，將另行執行真實世界外部驗證。
- **零 API Key、100% 本機離線運算**：無外部雲端 LLM API 金鑰與外部字型 CDN，所有運算皆於瀏覽器或本機離線完成。
- **學術研究原型邊界（Client-Side Prototype）**：本系統僅供研究護理師（CRN）整理併用藥草稿輔助，最終不良事件（AE／SAE）歸屬、CTCAE 分級與醫療簽核權限依法歸屬試驗主持人（PI／Sub-I）；瀏覽器端稽核紀錄僅為原型，正式臨床應用須整合後端不可竄改稽核儲存與院內 SSO。
- **Phase 2 推進中**：零 API 本機雙庫 BM25 Verifiable Clinical RAG（精確 `[char_start, char_end]` 病歷原文高亮＋Protocol 條文＋三重棄權閘門）、無送分詞雙語 OOD 基準與校準評估、以及 Client-Side SHA-256 雜湊鏈稽核原型。
