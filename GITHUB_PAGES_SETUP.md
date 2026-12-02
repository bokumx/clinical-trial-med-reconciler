# GitHub Pages 部署與 PhysioNet DUA 安全檢核指南

本專案為 **100% 瀏覽器離線運行、零 API Key、零個資／零 MIMIC 原始檔** 的靜態研究作品集，透過 `.github/workflows/deploy.yml` 即可在推送至 `main` 分支後自動完成單元測試、安全與 DUA 掃描並上線 GitHub Pages。

---

## 步驟 1：在 GitHub 建立公開 Repository

1. 前往 [https://github.com](https://github.com) 登入您的 GitHub 帳號。
2. 點右上角 **`+`** → **`New repository`**。
3. **Repository name** 填：`clinical-trial-med-reconciler`（GitHub Actions 會自動讀取 Repository 名稱設定 `VITE_BASE_PATH`）。
4. 選擇 **Public**（免費帳號須設為 Public 以啟用 GitHub Pages）。
5. **不要**勾選 "Add a README file" 或 ".gitignore"（專案已內建完整檔案與 `.gitignore` 防護）。
6. 點 **`Create repository`**。

---

## 步驟 2：推送前安全與 PhysioNet DUA 檢查

在專案根目錄執行：

```powershell
cd C:\Users\Jason\.gemini\antigravity\scratch\conmed-reconciler-ai
git status
```

確認即將上傳的清單中：
- 零 `.env`、`*.key`、API Key。
- 零 MIMIC-IV／OHDSI Athena／ED／Note 原始 `.zip` 或 `.csv.gz` 檔案（僅包含匿名統計結果 `web/src/data/evaluationResults.json` 與全合成教學個案）。

> `.github/workflows/deploy.yml` 亦內建自動 CI 檢查：每次推送皆會自動執行金鑰掃描、原始檔 DUA 檢查、24 項 Python 單元測試與前端 TypeScript 建置。

---

## 步驟 3：推送程式碼至 GitHub

確認遠端 Repository 指向您的 GitHub 帳號後執行推送（若需更換帳號可調整下方網址）：

```powershell
git remote set-url origin https://bokumx@github.com/bokumx/clinical-trial-med-reconciler.git
git push -u origin main
```

---

## 步驟 4：啟用 GitHub Pages 自動部署（僅須設定一次）

1. 進入 GitHub Repository → **`Settings`** → 左側選單 **`Pages`**。
2. **Build and deployment → Source** 選擇 **`GitHub Actions`**。
3. 切換至 **`Actions`** 分頁，確認 `Deploy ConMed-Reconciler to GitHub Pages` 全數通過。
4. 上線後專屬展示網址：
   ```text
   https://bokumx.github.io/clinical-trial-med-reconciler/
   ```
