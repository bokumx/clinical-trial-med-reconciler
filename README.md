# ConMed-Reconciler

**臨床試驗併用藥物（ConMed）時序核對與 EDC 標準化系統**

協助研究護理師（CRN / CRC）將未整理之電子病歷醫囑（EHR）核對並轉換為符合 CDISC SDTM `CM` 規範之併用藥物表單，整合確定性時序與用藥期間重建演算法、WHO ATC／OHDSI Athena 詞彙標準化（同時保留原始醫囑藥名 `CMTRT` 與標準學名 `CMDECOD`），以及於瀏覽器本地離線執行之輕量雙語線性小模型。

- **線上試用（GitHub Pages，100% 瀏覽器離線運行、零 API Key）**：[https://bokumx.github.io/clinical-trial-med-reconciler/](https://bokumx.github.io/clinical-trial-med-reconciler/)
- **完整實驗驗證與審計報告**：[`docs/EXPERIMENTAL_VALIDATION_REPORT.md`](docs/EXPERIMENTAL_VALIDATION_REPORT.md)
- **可機讀匿名統計數據**：[`web/src/data/evaluationResults.json`](web/src/data/evaluationResults.json)
- **部署與 DUA 檢核說明**：[`GITHUB_PAGES_SETUP.md`](GITHUB_PAGES_SETUP.md)

---

## 核心驗證成果摘要

所有真實世界外部驗證皆於本機離線串流 PhysioNet MIMIC-IV v3.1 與 OHDSI Athena OMOP v5 原始檔案完成（公開程式庫零病患個資、零原始個案列）。

| 評估構面 | 驗證規模與設計 | 核心量化結果 | 說明 |
| :--- | :--- | :--- | :--- |
| **詞彙標準化審計** | MIMIC-IV 前 `1,000,000` 筆處方（`825,911` 筆 `MAIN`） | Athena RxNorm **`92.85%`**（有效 NDC `97.89%`）<br>Athena WHO ATC **`91.48%`** · 本地 79 類字典 `42.00%` | 保留 `5.05%`（`38,726` 筆）複方成分；已知 5 類子字串誤配回歸 = **`0`** |
| **住院層級無循環外部驗證** | 固定具 eMAR 佐證之 `1,273` 次住院（`n = 684` 人，`9,059` 住院人日） | 純 CPOE Stage A → C：<br>人日 PPV `49.4% → 61.6%` · 單院 Cohen's $\kappa$ `0.379 → 0.584`<br>告警密度 **`-36.3%`**（`296.1 → 188.7` / 百人日） | 全程不輸入 eMAR；`2020–2022` 測試視窗 PPV `62.3%`、$\kappa = 0.608$、出院幽靈列 **`0.00%`** |
| **純重複告警劑量窗審計** | 抽離純重複開藥告警（`n = 3,757`，排除調藥與 PRN/STAT） | 藥理給藥間隔視窗偽重疊 **`76.8%`** `[74.9%, 78.6%]`<br>全告警精確時戳非重疊 `91.8%`（日曆日 `68.2%`） | 實證純醫囑資料之結構性天花板，說明住院核對整合 eMAR 之必要 |
| **急診入院用藥核對** | MIMIC-IV-ED v2.2 連結住院醫囑（`397` 次住院，`3,246` 筆居家成分） | 入院續用 **`64.7%`** · 暫停或異動 **`35.3%`** | 跨單位銜接對正確記錄停藥日（`CMENDTC`）具關鍵影響 |
| **確定性規則單元驗證** | `80` 組合成邊界規格（6 類情境，無統計可調參數） | **`80 / 80`** 通過（嚴格 F1 **`100.0%`**，餘藥 MAE **`0.00 d`**） | 對照純字串重疊 `14/80`（`19.0%`）與僅 ATC 重疊 `54/80`（`68.3%`，MAE `2.85 d`） |
| **無洩漏本地雙語 NLP** | 唯一範本 Nested 5-Fold CV（`0` 範本重疊，`267.8 KB` JSON） | 10 類適應症 F1 **`60.1%`**（勝 Word-TFIDF `43.2%`，`p = 4.22e-05`）<br>3 類 AE/MH/預防 F1 `76.5%`（兩行規則 **`94.0%`** 顯著勝出，`p = 0.0039`） | 以統計檢定驗證：結構化規則＋Trial Day 1 應為主幹，小模型僅作輔助下界 |
| **跨語言與安全性測試** | Python ↔ TypeScript 隨機對照＋單元測試＋前端安全斷言 | Python 單元 **`24/24`** · 跨語言 Fuzz **`545/545`** · 前端 P0 **`13/13`** | 驗證核心規則、劑量／頻次解析、NegEx v2 與 `emarContradicted` 防誤併 |

---

## 研究背景與問題定義

在臨床試驗資料管理流程中，研究護理師須定期將未整理的電子病歷醫囑（CPOE）、轉床紀錄（ADT）、護理給藥紀錄（eMAR）、檢驗與病程紀錄彙整至電子資料擷取系統（EDC / CDISC SDTM `CM`）。實務作業中常見四項時間與資料不一致問題：

1. **純醫囑（CPOE）與實際床邊給藥（eMAR）落差**：住院醫囑開立時間常與實際護理給藥不同步。於 MIMIC-IV v3.1 `1,273` 次具 eMAR 住院之無循環實測中，未清理之原始 CPOE 用藥人日陽性預測值（PPV）僅 `49.4%`（逾半數預測用藥日並未實際給藥）；即便經完整 CPOE 清理並排除調藥與 PRN/STAT，純重複告警（`n = 3,757`）在藥理給藥間隔視窗內仍有 `76.8%` 未於床邊實際重疊給藥。
2. **轉床重複開藥（Bed-Transfer Duplication）與住院狀態區隔**：受試者於急診、一般病房與加護病房轉床時（如 `ER → Ward 5A → Ward 8B`、`Ward 6C → CCU`），常產生跨單位重複醫囑。此類重疊**不可**套用門診餘藥順延（否則將虛構出院後之幽靈用藥期間），同時須在短期院內銜接（`≤3` 天）後保留原常規醫囑尾段，且當 eMAR 給藥時戳顯示兩筆醫囑確實重疊施打時，必須阻擋自動合併並提示人工查核。
3. **門診提早領藥之重疊藥量順延（Days' Supply Carry-over）與劑量調整分段**：門診慢性處方提早回診領藥時，須以精確日曆運算計算聯集期間用藥持有率（MPR）與淨餘藥順延天數（`0.00 d` MAE），並合併 0 天間隔之連續領藥；若期間發生劑量、頻次或給藥途徑異動（如 `5 mg → 10 mg`、`IV → PO`），則須截斷前段 `CMENDTC` 並將累計餘藥歸零，拆分為獨立 SDTM 紀錄。
4. **GCP ALCOA+ 權責分離與詞彙防誤配**：依臨床試驗規範，系統須同時保留原始醫囑藥名（`CMTRT`）與標準學名（`CMDECOD` / WHO ATC），區分研究護理師草稿整理與試驗主持人（PI / Sub-I）醫療判定（CTCAE v5.0 分級、既往病史惡化之 TEAE 提示、ICH E2A 住院 SAE 警示）；詞彙比對亦須防止複方誤判單方、眼用／外用與全身給藥 ATC 混淆，以及子字串誤配（如 `5-ASA` 誤配為 `ASPIRIN`）。

---

## 系統架構

本系統採混合神經符號（Hybrid Neuro-Symbolic）四層架構：將跨月日曆算術、住院／門診狀態機與詞彙優先序交由確定性符號規則處理，避免生成式語言模型在日期加減與餘藥累計時產生誤差；非結構化中英病歷則由 `267.8 KB` 本地端線性小模型提供可追蹤特徵權重之輔助判讀，並全程於瀏覽器離線運行。

```mermaid
flowchart LR
    subgraph Input["資料匯入層（本機離線／院內授權）"]
        I1["標準／MIMIC-IV CSV"]
        I2["SMART on FHIR R4\n(OAuth 2.0 + PKCE S256)"]
        I3["模擬個案\n(CPOE / ADT / eMAR / ICD-10 / Lab / SOAP)"]
    end

    subgraph L1["Layer 1：雙層詞彙標準化"]
        T1["前端 79 類藥品字典\n三階段優先序＋詞邊界防護"]
        T2["後端 OHDSI Athena OMOP v5\nNDC → RxNorm 複方 → 途徑別 WHO ATC"]
    end

    subgraph L2["Layer 2：設定分流確定性時序引擎"]
        E1["住院狀態機 (ER/WARD/ICU)\n轉床不順延＋eMAR 矛盾防呆"]
        E2["門診連續順延 (OPD)\n精確日曆＋聯集 MPR＋0 天銜接"]
        E3["調藥／途徑分段與 STAT/PRN 例外\n劑量／頻次／途徑解析 (Py↔TS 一致)"]
    end

    subgraph L3["Layer 3：本地可解釋 NLP 下界"]
        N1["NegEx v2 雙語否定詞濾除\n(訓練與推論一致)"]
        N2["char_wb (2–4) TF-IDF + L2 LR\n267.8 KB 離線權重檢視 (XAI)"]
    end

    subgraph L4["Layer 4：人機協作與標準匯出"]
        H1["CRN 草稿核對／行內編輯\n區分 PI 醫療簽章與 SAE 提醒"]
        H2["CDISC SDTM CM CSV\nFHIR R4 MedicationStatement JSON"]
    end

    Input --> L1 --> L2 --> L4
    Input --> L3 --> L4
```

| 架構層級 | 主要實作檔案 | 技術重點與安全防護 |
| :--- | :--- | :--- |
| **Layer 1：詞彙標準化** | `ml_pipeline/drug_dictionary.py`<br>`web/src/data/drugDictionary.json`<br>`ml_pipeline/run_mimic_external_validation.py` | 三階段優先序（複方與未登錄複方防呆 → 有效主藥 → 獨立小體積沖管液／稀釋液排除，保留 `≥500 mL` 復甦輸液）；支援依給藥途徑選擇 ATC（如 `Dexamethasone` 眼用 `S01BA01` vs. 口服 `H02AB02`、`Ketoconazole` 外用 `D01AC08` vs. 全身 `J02AB02`）；嚴格 ASCII 詞邊界比對（`5-ASA` 不誤配 `ASPIRIN`，單方 `HCTZ` 正常對應且未登錄複方維持 `UNMAPPED`）。 |
| **Layer 2：確定性時序引擎** | `ml_pipeline/reconciliation_engine.py`<br>`web/src/engine/reconciler.ts` | 支援多格式劑量與頻次解析（`1/2 顆`、`50 µg/μg → 0.05 mg`、`5 to 10 mg`、`ONCE DAILY`、`STAT THEN Q8H`、`QIDAC`）；支援 ISO-8601 部分日期、Excel 斜線日期（`2026/3/1`）與台灣民國年（`115/03/01`）；內建 `emarContradicted` 防呆（當 `prevLastMs >= currFirstMs` 時阻擋合併且不標示已驗證）、不偽造缺漏之 ADT/eMAR 佐證。 |
| **Layer 3：本地雙語 NLP** | `ml_pipeline/train_small_nlp_model.py`<br>`web/src/engine/localNlpModel.ts`<br>`web/src/data/nlpModelWeights.json` | `char_wb` (2–4 gram, `max_df=0.85`) TF-IDF ＋ L2 多類別邏輯迴歸；內建訓練與推論一致之 NegEx v2（處理英文逗號 ROS 列舉、`non-febrile`/`Fever (-)`、中文半形逗號與生命徵象截斷，並保護 `無效`／`無法入睡`／`無力` 等偽否定詞）；逐筆呈現詞彙特徵權重供人工查核。 |
| **Layer 4：核對介面與匯出** | `web/src/components/InteractiveWorkbench.tsx`<br>`web/src/components/MedicationTimeline.tsx`<br>`web/src/engine/smartFhirClient.ts` | 單一受試者 CSV 隔離（Big5/UTF-8 自動偵測、中文就醫別對應、載入外部資料時自動重置病歷與試驗方案設定）；病歷預設唯讀（符合 ALCOA+ 原始性）；Stage 4 完整行內編修與 ISO-8601 驗證；匯出符合 Pharmaverse 規範之 **CDISC SDTM `CM` CSV**（`CMDOSE`/`CMDOSTXT` 互斥、`PO/NG → ORAL`、防公式注入跳脫）與 **FHIR R4 JSON**；SMART on FHIR 強制 `iss`、`authorization_endpoint` 與 `token_endpoint` HTTPS 白名單檢核。 |

---

## 核心核對規則與情境圖例

下圖以時間軸對照四種主要醫囑核對情境，呈現系統如何將原始未整理之 EHR 醫囑轉換為符合 CDISC SDTM `CM` 規範之併用藥物區間：

![Core Deterministic Temporal Reconciliation Rules](docs/figures/fig1_reconciliation_patterns.png)

| 規則編號與情境 | 觸發條件 | 引擎處理邏輯與安全邊界 |
| :--- | :--- | :--- |
| **Rule 1：轉床重複開藥** | 住院醫囑（`ER / WARD / ICU`）同成分跨單位重疊且劑量／頻次／途徑一致 | 合併為單一連續用藥區間，**不順延**重疊天數；若 eMAR 顯示前筆末次給藥晚於後筆首次給藥（`emarContradicted`），自動阻擋合併並提示人工覆核。 |
| **Rule 2：門診提早領藥順延** | 門診處方（`OPD`）提早回診形成天數重疊，且劑量／頻次／途徑未變 | 以精確日曆運算計算聯集期間 MPR 與淨餘藥順延日數；間隔 0 天之連續領藥亦自動銜接合併。 |
| **Rule 3：劑量與途徑調整分段** | 重疊期間出現劑量、頻次或給藥途徑改變（含跨單位防護，如 `IV → PO`） | 截斷前筆 `CMENDTC` 至新醫囑前一日並將累計餘藥歸零；另保留短期院內銜接（`≤3` 天）後之原常規醫囑續用尾段。 |
| **Rule 4：STAT / PRN 臨床例外** | 單次急用（`STAT`）或需要時給藥（`PRN`）與常規醫囑重疊 | 獨立保留為個別 SDTM 紀錄，不覆蓋或截斷常規醫囑起訖日；`STAT THEN Q8H` 等續接寫法受保護不誤判為單日給藥。 |
| **Rule 5：跨單位／出院帶藥銜接** | 住院醫囑銜接出院帶藥或同日重複開立 | 依院內／出院設定區分重疊計算，避免虛構出院後幽靈用藥列；並檢核住院紀錄觸發獨立之 ICH E2A SAE 提醒。 |

---

## MIMIC-IV v3.1 真實世界外部驗證（住院層級無循環設計）

為避免以合成資料自評或循環引用 eMAR 作為評估標準，本研究於本機離線串流 PhysioNet **MIMIC-IV v3.1**（`364,627` 位病患）、**OHDSI Athena OMOP v5**（`NDC 20260823 → RxNorm 20260601 → ATC 2026-02-01`）、**MIMIC-IV-ED v2.2** 與 **MIMIC-IV-Note v2.2**。全體病患嚴格依 `anchor_year_group` 進行零重疊時間切分（`2008–2016` Train `249,513` 人 / `2017–2019` Val `65,941` 人 / `2020–2022` Test `49,173` 人，`0` 人重疊），並抽取具多次轉床之住院佇列（`n = 854` 人，`2,073` 次住院）。

為排除 2008–2016 尚未導入 eMAR 之歷史住院混雜，並消除跨次住院配對造成之 $O(K^2)$ 真陰性膨脹，無循環一致性實驗嚴格鎖定**具床邊 eMAR 佐證之住院次**（**`n = 684` 人、`1,273` 次住院、`9,059` 住院人日**），於單次住院（`hadm_id`）網格上以獨立 eMAR 作為外部參考標準，並以 1,000 次病患分群 Bootstrap 估計 95% 信賴區間：

![MIMIC-IV v3.1 Admission-Level Non-Circular External Validation](docs/figures/fig2_mimic_external_validation.png)

### Table 1. 住院層級（`hadm_id`）無循環 CPOE vs. 獨立床邊 eMAR 實測結果

| 系統階段（固定 `1,273` 次 eMAR 住院，`n = 684`，`9,059` 住院人日） | 告警 / 百人日 `[95% CI]` | EDC / 百人日 | 出院幽靈列 % | 用藥人日 Sens / PPV | 人日 F1 · 單院 $\kappa$ `[95% CI]` | 全告警時戳 / 純重複劑量窗偽重疊 `[95% CI]` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Stage A：原始 CPOE 醫囑（未清理、原始轉床） | `296.1` `[275, 318]` | `397.4` | `0.34%` | `98.9% / 49.4%` | `65.9% · 0.379` `[0.35, 0.40]` | `89.7%` `[89.0, 90.4]` |
| Stage B：＋ Athena 複方標準化（NDC→ATC）與藥局清理 | `188.8` `[176, 203]` | `336.7` | `0.11%` | `98.5% / 61.7%` | `75.8% · 0.584` `[0.57, 0.60]` | `92.7%` `[91.9, 93.5]` |
| **Stage C：＋ 修正 ADT 轉床與住院狀態機（純 CPOE）** | **`188.7` `[176, 203]`** | **`489.8`** | **`0.09%`** | **`98.5% / 61.6%`** | **`75.8% · 0.584` `[0.57, 0.60]`** | **`91.8%` / 重複劑量窗 `76.8%` `[74.9, 78.6]`** |
| *參考基準：床邊 eMAR 實際給藥（僅報作業負荷，不自評）* | *`71.6` `[65, 79]`* | *`354.0`* | *`0.10%`* | *N/A (Ref)* | *獨立參考標準（零自評）* | *N/A (Ref)* |
| *分層敏感度：`2020–2022` 測試視窗 Stage C（`440` 次住院，`n = 275`）* | *`198.4`（eMAR `80.1`）* | *`479.7`* | *`0.00%`* | *`98.7% / 62.3%`* | *`76.4% · 0.608` `[0.58, 0.63]`* | *`91.3%` / 重複劑量窗 `74.8%` `[72.2, 78.1]`* |

### Table 2. 2008–2022 真實時間切分之跨模組覆蓋漂移與急診／病摘審計

| 時間視窗（零受試者重疊） | 轉床佇列 `n` | ICD-10 編碼率 | 床邊 eMAR 覆蓋率 | MIMIC-IV-Note v2.2 覆蓋率 |
| :--- | :---: | :---: | :---: | :---: |
| `2008–2016`（Train） | `287` | `39.2%` | `45.3%` | `65.2%` |
| `2017–2019`（Validation） | `292` | `100.0%` | `96.6%` | `63.3%` |
| **`2020–2022`（Held-Out Test）** | **`275`** | **`100.0%`** | **`98.4%`** | **`0.0%`** |

### 主要實證發現
1. **純 CPOE 階段性改善（零 eMAR 輸入）**：由 Stage A 至 Stage C，每百住院人日告警密度下降 **`36.3%`**（`296.1 → 188.7`），出院後幽靈 EDC 列降至 **`0.09%`**（`2020–2022` 測試視窗達 **`0.00%`**），住院誤計順延由 `26,805` 筆降至 **`0`**，轉床重複醫囑檢出數增加 **`27.0` 倍**（`16 → 432`）；獨立 eMAR 用藥人日 PPV 由 `49.4%` 提升至 `61.6%`（單次住院 $\kappa$：`0.379 → 0.584`，`+0.205`），且因保留短期院內銜接尾段，敏感度穩定維持於 `98.46%`。Stage B → C 之 EDC 建議列數增加（`336.7 → 489.8` / 百人日）屬刻意設計之 SDTM 合規權衡，用以將 `4,681` 筆調藥與 `8,654` 筆 PRN/STAT 正確拆分為獨立劑量區段。
2. **純重複開藥告警之藥理劑量窗審計**：將純重複告警（`n = 3,757`：`432` 筆轉床重複＋`3,325` 筆同日重複，排除調藥與 PRN/STAT）抽離並以各藥品藥理給藥間隔視窗比對床邊 eMAR 後，仍有 **`76.8%`** `[74.9%, 78.6%]` 未在床邊實際重疊給藥（僅 `23.2%` 屬實質劑量窗重疊；全告警精確時戳非重疊為 `91.8%`、日曆日為 `68.2%`，兩者相差 `23.6` 個百分點之同日換藥粒度誤差），顯示住院併用藥物核對若僅仰賴醫囑資料即存在明確上限，必須整合 eMAR。
3. **急診居家用藥銜接與出院病摘結構漂移**：佇列中 `30.7%`（`637 / 2,073`）住院經急診收治（`3,823` 筆 Pyxis 調劑、`5,063` 筆居家 `medrecon`）；經 Athena 標準化比對 `397` 次住院（`3,246` 筆居家成分）發現，**`64.7%`** 於入院後續用、**`35.3%`** 暫停或異動。另一方面，`MIMIC-IV-Note v2.2` 共涵蓋 `1,006` 份出院病摘（中位長度 `9,996` 字元、`98.1%` 含 `Discharge Medications` 段落、`85.0%` 含顯性否定語句），但於 `2020–2022` 測試期覆蓋率降至 **`0.0%`**，驗證系統應以結構化跨資料表融合為主幹，而非單獨仰賴自由文本。

---

## 詞彙標準化審計、規則單元驗證與無洩漏雙語 NLP 對照

> **範圍界定**：以下 `80` 組合成規格僅用於驗證無統計可調參數之確定性時序規則（不宣稱規則之 Train/Val/Test 泛化切分）；真實世界外部驗證請見上方 MIMIC-IV v3.1 實驗。

![Terminology Coverage, Rule Unit Verification, and Leak-Free NLP Baselines](docs/figures/fig3_terminology_and_baselines.png)

### Table 3. 100 萬筆處方詞彙標準化審計（`825,911` 筆 `MAIN` 處方）

| 標準化層級 | `MAIN` 處方覆蓋率 | 比對機制與品質檢核 |
| :--- | :---: | :--- |
| 前端離線 `79` 類詞彙字典 | `42.00%` | 自由文本三階段安全優先序與詞邊界比對 · 已知 5 類子字串誤配回歸 = **`0`** |
| **OHDSI Athena OMOP v5（RxNorm 成分）** | **`92.85%`** | 美國 NDC 查表（有效 NDC **`97.89%`**；原生支援 9 碼與 11 碼 NDC）· 保留 **`5.05%`**（`38,726` 筆）複方 |
| **OHDSI Athena OMOP v5（WHO ATC）** | **`91.48%`** | RxNorm → WHO ATC 依給藥途徑精確挑選（區分眼用、外用與全身用藥） |

> 註：自由文本詞彙比對與美國 NDC 結構化查表屬於不同任務層級（非直接比較）；應用於台灣醫院時，後端詞彙服務將以**衛福部健保十碼藥品代碼（NHI Drug Code）**對應至 WHO ATC / RxNorm 取代美國 NDC。

### Table 4. 確定性規則單元規格消融與跨月日曆算術測試

| 規則配置（`80` 組合成邊界規格） | 通過規格數 | 嚴格分類 F1 | 餘藥順延 MAE | 跨月算術壓力測試（`n = 28` 餘藥個案） |
| :--- | :---: | :---: | :---: | :--- |
| 對照組 1：純藥名字串重疊 | `14 / 80`（`17.5%`） | `19.0%` | `2.27 d` | 忽略餘藥順延基準：`6.86 d` MAE |
| 對照組 2：僅 WHO ATC 重疊（無臨床規則） | `54 / 80`（`67.5%`） | `68.3%` | `2.85 d` | 固定 30 天近似推估：`1.14 d` MAE |
| **完整確定性規則（本系統）** | **`80 / 80`（`100.0%`）** | **`100.0%`** | **`0.00 d`** | **確定性日曆演算法：`0.00 d` MAE** |

### Table 5. 無洩漏本地雙語 NLP 小模型與精確 McNemar 配對檢定

於唯一範本層級執行 Nested 5-Fold 交叉驗證（`0` 範本重疊，訓練與推論使用一致之 NegEx v2 否定詞濾除，輸出 `267.8 KB` 權重 JSON），並採對數空間精確雙尾 McNemar 檢定與多種基線對照：

| 評估任務 | `char_wb (2–4)` Nested 5-Fold F1 `[95% CI]` | 對照基線（Macro-F1） | 精確 McNemar 檢定與方法學判讀 |
| :--- | :---: | :--- | :--- |
| **用藥原因 10 類（`CMINDC`，`n = 160`）** | **`60.1%`** `[52.1%, 66.8%]`<br>（Test `65.4%` · E2E `87.5%`） | Word-TFIDF `43.2%` `[36.2%, 49.1%]`<br>多數類 `2.9%`（Acc `9.4%`） | 顯著優於空白分詞 Word-TFIDF（**`p = 4.22e-05`**, $b=46, c=14$）與多數類（`p < 0.0001`），印證字元 n-gram 對中英夾雜文本之優勢，同時確認純線性分類仍須結合 ICD-10 與人工覆核 |
| **AE / MH / 預防歸屬（`n = 66`）** | `76.5%` `[64.9%, 87.4%]`<br>（Test `89.6%` · E2E `100.0%`） | **兩行規則 `94.0%`** `[87.5%, 98.7%]`<br>Word-TFIDF `71.5%` `[58.6%, 82.7%]` | **兩行結構化規則（早於 Day 1 → MH；預防字詞 → PROPHYLAXIS；其餘 → AE）顯著勝過小樣本線性分類器（`p = 0.0039`**, $b=0, c=9$；`char_wb` vs. `word` `p = 0.50`），提供直接統計依據說明為何系統以結構化日期與方案規則為主、線性模型僅作文字輔助下界 |

---

## 工程品質與跨語言一致性驗證

| 驗證項目 | 涵蓋範圍 | 結果 |
| :--- | :--- | :---: |
| **Python 單元與回歸測試**（`ml_pipeline/test_engine.py`） | 詞彙安全防護（`5-ASA`、單方 `HCTZ`、複方與未登錄複方、途徑別 ATC、`≥500 mL` 輸液）、劑量／頻次（`1/2 顆`、`50 µg`、`ONCE DAILY`、`STAT THEN Q8H`）、規則邏輯（0 天 OPD 銜接、Rule 3 短期橋接尾段、聯集 MPR、NaN/Inf 防護）、NegEx v2、零洩漏切分 | **`24 / 24 PASS`** |
| **Python ↔ TypeScript 跨語言 Fuzz 測試** | `150` 組藥品對應 ＋ `100` 組劑量解析 ＋ `80` 組頻次解析 ＋ `15` 組 NegEx v2 ＋ `200` 組隨機多筆醫囑核對個案 | **`545 / 545 一致`** |
| **前端 P0 臨床安全斷言**（TypeScript） | `emarContradicted` 阻擋誤併、無日期 FHIR `"UNKNOWN"` 安全處理、複合生命徵象 `SpO2 85%` CTCAE Grade 3、Excel／民國年日期、中文照護設定、模擬個案 A/B 不變量 | **`13 / 13 PASS`** |
| **建置、離線與 CI 合規掃描**（`.github/workflows/deploy.yml`） | `tsc -b && vite build`、API Key 樣式掃描、PhysioNet / Athena 原始檔掃描、離線瀏覽器 E2E（0 Console 錯誤、0 外部連線） | **全數通過** |

---

## 研究限制與台灣醫院導入規劃

### 已揭露之五項研究限制
1. **門診順延外部驗證缺口**：MIMIC-IV 以美國住院資料為主（住院端門診順延觸發為 `0` 筆），雖已透過 MIMIC-IV-ED `medrecon` 量化入院居家用藥差異（`35.3%`），台灣門診 28 天慢性病連續處方箋提早領藥行為仍須後續以國內健保或院內門診資料驗證。
2. **詞彙對照之跨地區遷移性**：OHDSI Athena `92.85%` RxNorm 覆蓋仰賴美國 NDC 代碼；應用於台灣醫療機構時，須介接衛福部健保十碼藥品代碼對應表。
3. **輕量線性 NLP 之表達能力下界**：無洩漏 10 類適應症 Nested 5-Fold Macro-F1 為 `60.1%`，且 3 類歸屬由兩行規則顯著勝出，故線性模型僅作為結構化診斷／檢驗與人工覆核之輔助層；跨句否定與複雜語境後續須於公開基準（如 n2c2 2018/2022）及 IRB 核准之中文病歷評估院內微調開源醫學語言模型。
4. **時間粒度限制**：現行 SDTM 表格以日期（`YYYY-MM-DD`）為主，由 MIMIC-IV 審計可知日曆日與精確時戳之間存在 `23.6` 個百分點之同日換藥粒度差異，後續須於標準匯入層保留完整 ISO-8601 時間戳記。
5. **法規合規邊界**：本展示原型之審核操作紀錄僅存於瀏覽器單次工作階段，正式臨床試驗使用前須串接機構 SSO 權限分離（CRN 草稿 → PI 簽章）與後端不可竄改之 21 CFR Part 11 稽核軌跡。

### 台灣醫院三階段導入架構

| 導入階段 | 系統整合方式 | 對應標準與合規要點 |
| :--- | :--- | :--- |
| **階段一：院內單機批次匯入** | 由院內 HIS 匯出報表與健保雲端藥歷（NHI PharmaCloud），於內網離線核對 | 欄位轉接器 ＋ 健保十碼藥品代碼 ↔ WHO ATC 對應表（零 IT 改動） |
| **階段二：TW Core FHIR 側欄整合** | 以 SMART on FHIR Sidecar App 掛載於 HIS 病歷側欄，經 OAuth 2.0 授權自動拉取 6 類資源 | 衛福部 TW Core FHIR IG（`MedicationRequest` / `Encounter` / `MedicationAdministration` / `Condition` / `Observation` / `DocumentReference`），核對後經 REDCap API 或 HL7 Vulcan（CDISC ODM）回寫 EDC |
| **階段三：法規稽核與院內模型驗證** | 建置後端不可竄改稽核與院內 GPU 離線微調開源醫學語言模型 | 院內 SSO 權限控管（CRN 草稿／PI 簽章分離）、21 CFR Part 11 與前瞻性 IRB 人因交叉計時驗證 |

---

## 專案目錄結構與本地重現

```text
conmed-reconciler-ai/
├── ml_pipeline/
│   ├── drug_dictionary.py               # 79 類藥品字典、三階段優先序與途徑別 ATC
│   ├── reconciliation_engine.py         # 確定性時序與用藥期間重建引擎（Rule 1–5）
│   ├── train_small_nlp_model.py         # 無洩漏 Nested 5-Fold CV、NegEx v2 與 McNemar 檢定
│   ├── generate_benchmark_and_eval.py   # 80 組規則單元規格與日曆壓力測試
│   ├── run_mimic_external_validation.py # 本機離線 MIMIC-IV / Athena / ED / Note 串流驗證
│   ├── generate_readme_figures.py       # 由 evaluationResults.json 重現本頁三張圖表
│   └── test_engine.py                   # 24 項單元與臨床安全回歸測試
├── web/
│   ├── src/engine/                      # TypeScript 核對引擎、本地 NLP 與 SMART on FHIR 客戶端
│   ├── src/components/                  # 核對工作台、用藥時間軸、實驗驗證頁與 TW FHIR 預覽
│   └── src/data/                        # 匿名統計 JSON、離線模型權重（267.8 KB）與全合成個案
├── docs/
│   ├── EXPERIMENTAL_VALIDATION_REPORT.md # 完整實驗驗證與系統審計報告
│   └── figures/                         # 圖例與外部驗證圖表（PNG, 300 DPI）
└── .github/workflows/deploy.yml         # CI 安全／DUA 掃描、單元測試與 GitHub Pages 自動部署
```

### 重現單元測試、基準數據與圖表
```bash
# 執行 24 項 Python 單元與臨床安全測試
python -m unittest ml_pipeline/test_engine.py -v

# 重現 80 組規則單元規格驗證與本地 NLP 訓練／對照實驗
python ml_pipeline/generate_benchmark_and_eval.py

# 由 evaluationResults.json 重新繪製本頁三張圖表至 docs/figures/
python ml_pipeline/generate_readme_figures.py

# 選用（僅限具備 PhysioNet 授權並於本機持有原始壓縮檔之研究者）：
python ml_pipeline/run_mimic_external_validation.py \
  --mimic-zip /path/to/mimic-iv-3.1.zip \
  --athena-zip /path/to/athena_omop_v5.zip \
  --ed-zip /path/to/mimic-iv-ed-2.2.zip \
  --note-zip /path/to/mimic-iv-note-2.2.zip
```

### 本地啟動網頁應用程式
```bash
cd web
npm install
npm run dev
```

---

## 資料隱私、PhysioNet DUA 與法規聲明

- **全合成展示資料、零 MIMIC 原始數據**：公開程式庫內建之教學個案與測試規格皆為人工合成；本程式庫不含任何 PhysioNet MIMIC-IV 個案列、`subject_id` / `hadm_id` 或原始病歷文字（受 `.gitignore` 與 CI 自動掃描防護）。
- **零 API Key、100% 本機離線運算**：已移除所有外部雲端 API 金鑰輸入與外部字型 CDN 連線，所有藥物核對與雙語小模型推論皆於使用者瀏覽器記憶體內離線完成。
- **學術研究原型邊界**：系統輸出僅供研究護理師整理草稿輔助；所有不良事件（AE）判定、NCI-CTCAE v5.0 分級與嚴重不良事件（SAE）評估均須由試驗主持人（PI / Sub-I）進行醫療簽章確認。
