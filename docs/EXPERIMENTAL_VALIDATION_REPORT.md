# ConMed-Reconciler 系統驗證與方法學報告（Phase 1 基線版）

本文件記錄 **ConMed-Reconciler** 公開研究原型之確定性單元規格驗證、跨語言契約一致性測試、HL7 FHIR R4 × TW Core IG 與 CDISC SDTM IG v3.4 標準合規檢核，以及無洩漏本地雙語線性小模型配對基準實驗。

> **資料範圍聲明**：本公開版本所有驗證結果均來自 100% 人工合成之單元規格、黃金契約向量與合成歷程個案，**不含任何真實病患個資（Zero PHI）或受管制臨床資料庫數據**。外部真實世界 EHR 驗證（例如日後於合法授權之去識別化重症資料庫或通過 IRB 審查之台灣醫院病歷）列為後續研究階段。

---

## 1. 跨語言 Single Source of Truth（SSOT）與一致性驗證

為消除 Python 研究管線與 TypeScript 瀏覽器端實作漂移，系統將所有核心詞彙、受控術語與黃金測試向量抽離至 `shared/`：

- **`shared/terminology/drug_catalog.v1.json`**：77 類常見試驗併用藥（每類均附 NLM RxNorm 精確 `IN`/`MIN` RxCUI、WHO ATC 與繁體中文別名）＋ 2 類非併用藥排除項（共 79 類）。
- **`shared/terminology/lexicon_and_ct.v1.json`**：CDISC SDTM IG v3.4 受控術語（`CMROUTE`、`CMDOSU`、`CMDOSFRQ`）、正式區分口服與鼻胃管（`PO ≠ NG`）、固定複方與台灣常見 OTC 護欄、以及雙語 NegEx v2 規則。
- **`shared/contracts/golden_reconciliation_suite.v1.json`**：150 組跨語言黃金契約向量（詞彙 44、劑量 24、頻次 24、日期含民國年與部分日期 16、NegEx 14、時序核對 28）。

透過 `scripts/verify_cross_lang_parity.py` 同步執行零第三方依賴 Python 套件 `conmed_engine/` 與前端 `web/src/domain/`：
- **150 / 150 黃金契約向量**：100.0% 輸出完全一致（0 差異）。
- **4 / 4 完整歷程病患案例**：所有分流結果、矛盾偵測與建議 EDC 區間 100.0% 一致。

---

## 2. 確定性規則單元規格驗證（80 組合成規格）

規則引擎不含可調統計參數，因此以 80 組涵蓋六大時序邊界的單元規格驗證各層模組貢獻：

![Deterministic Temporal Reconciliation Patterns](figures/fig1_reconciliation_patterns.png)

| 規則配置 | 通過規格 | 嚴格 F1 | 餘藥 MAE |
| :--- | :---: | :---: | :---: |
| 對照組 1：純原始藥名字串重疊 | 14 / 80 | 19.0% | 2.27 d |
| 對照組 2：僅導入 WHO ATC 標準化（無臨床規則） | 54 / 80 | 68.3% | 2.85 d |
| **本系統：完整確定性規則狀態機 ＋ WHO ATC/RxNorm** | **80 / 80** | **100.0%** | **0.00 d** |

- 跨月（28 / 30 / 31 天）餘藥日曆算術壓力測試（$n=28$）：確定性引擎 `0.00 d` MAE vs. 30 天近似法 `1.14 d` vs. 無順延基線 `6.86 d`。

---

## 3. 無洩漏雙語本地線性小模型配對基準（Nested 5-Fold CV）

為誠實檢驗 `267.8 KB` 本地字元 n-gram（`char_wb`, 2–4 grams）＋ L2 Logistic Regression 模型之能力下界，於**唯一範本層級（0 範本重疊）**執行 Nested 5-Fold CV、1,000× Bootstrap 95% CI 與精確雙尾 McNemar 檢定：

| 任務 | char_wb Macro-F1 [95% CI] | 對照基線 | 精確 McNemar $p$ 值 | 方法學判讀 |
| :--- | :---: | :---: | :---: | :--- |
| **10 類用藥原因（`CMINDC`, $n=160$）** | **60.1%** `[52.1%, 66.8%]` | Word-TFIDF 43.2%<br>Majority 9.4% | $p < 0.0001$ | 中英夾雜病歷採字元 n-gram 顯著優於空白分詞，但純線性模型無法單獨勝任複雜跨句推論，須搭配可追溯原文檢索與 HITL。 |
| **3 類歸屬（AE / MH / Prophylaxis, $n=66$）** | **76.5%** `[64.9%, 87.4%]` | **兩行時序規則 94.0%**<br>Word-TFIDF 71.5% | $p = 0.0039$（規則勝） | 結構化時序規則顯著優於小樣本文字模型，直接佐證系統採「確定性規則優先、文字檢索輔助」之架構。 |

---

## 4. 醫療資訊標準合規檢核（FHIR R4 × TW Core IG × CDISC SDTM IG v3.4）

1. **SMART on FHIR R4 客戶端**（`web/src/adapters/`）：
   - 實作 `fhirGetAllPages()` 自動追蹤 `Bundle.link[relation="next"]` 並於每一頁重驗受信任白名單；
   - 支援 EHR Launch 與 Standalone Launch（`launch/patient`）；
   - 補收 `MedicationStatement` 與 `DocumentReference`（安全解碼 UTF-8 base64 純文字 SOAP），展開 `Encounter.location[]` 轉床鏈，直讀 `coding[]` 且移除 `injection → STAT` 猜測。
2. **零相依 TW Core IG 即時驗證器**（`web/src/domain/fhir/twCoreValidator.ts`）：
   - 檢核 8 類資源之 R4 必填欄位與衛福部 TW Core Must-Support 元素。
3. **完整 CDISC SDTM IG v3.4 匯出 ＋ 12 條 Mini Pinnacle 21 規則**（`web/src/domain/sdtm/`）：
   - 匯出 26 欄 `CM`（無 Day 0 公式 `CMSTDY`/`CMENDY`、`CMSPID`、`CMCAT`、`CMSTRTPT`/`CMSTTPT`、`EPOCH`）、10 欄 `SUPPCM`（7 顆標準 `QNAM`）、7 欄 `RELREC`（嚴格 `RELTYPE=""`）與 **Dataset-JSON v1.1**；
   - 內建 4 位歷程案例全數通過 **`12/12 PASS`**，且單元測試逐一驗證全部 12 條規則（`SD0001`–`SD0012`）負向攔截能力。

---

## 5. 限制與 Phase 2 規劃

- 本階段尚未納入受管制真實醫院資料集；後續將在 Phase 2 建立零 API 本機雙庫 BM25 Clinical RAG（精確字元偏移高亮＋三重棄權閘門）與無送分詞雙語 OOD 基準，並於取得合法資料授權與 IRB 核准後進行外部臨床驗證。
