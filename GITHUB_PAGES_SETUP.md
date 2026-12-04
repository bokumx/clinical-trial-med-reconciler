# GitHub Pages 部署與資料隱私檢核指南

本專案為 **100% 瀏覽器離線運行、零 API Key、零真實病患個資（Zero PHI）** 的臨床試驗併用藥物核對研究原型，透過 `.github/workflows/deploy.yml` 於推送至 `main` 分支後自動執行單元測試、跨語言一致性驗證、安全掃描並部署至 GitHub Pages。

---

## 步驟 1：在 GitHub 建立公開 Repository

1. 前往 [https://github.com](https://github.com) 登入您的 GitHub 帳號。
2. 點右上角 **`+`** → **`New repository`**。
3. **Repository name** 填：`clinical-trial-med-reconciler`（GitHub Actions 會自動讀取 Repository 名稱設定 `VITE_BASE_PATH`）。
4. 選擇 **Public**（免費帳號須設為 Public 以啟用 GitHub Pages）。
5. **不要**勾選 "Add a README file" 或 ".gitignore"（專案已內建完整檔案與 `.gitignore` 防護）。
6. 點 **`Create repository`**。

---

## 步驟 2：推送前安全與零個資檢查

在專案根目錄執行：

```bash
cd /path/to/conmed-reconciler-ai
git status
```

確認即將上傳的清單中：
- 零 `.env`、`*.key`、API Key 或個人 Token。
- 零真實病患個資（PHI）或受管制醫療資料庫原始檔（公開頁面僅使用 100% 合成歷程個案與標準規範測試集）。

> `.github/workflows/ci.yml` 與 `.github/workflows/deploy.yml` 亦內建自動 CI 檢查：每次推送皆會自動執行金鑰掃描、SSOT 驗證、Python/Vitest 單元測試、跨語言一致性檢核與前端建置。

---

## 步驟 3：推送程式碼至 GitHub

確認遠端 Repository 指向您的 GitHub 帳號後執行推送：

```bash
git remote set-url origin https://github.com/<your-username>/clinical-trial-med-reconciler.git
git push -u origin main
```

---

## 步驟 4：啟用 GitHub Pages 自動部署（僅須設定一次）

1. 進入 GitHub Repository → **`Settings`** → 左側選單 **`Pages`**。
2. **Build and deployment → Source** 選擇 **`GitHub Actions`**。
3. 切換至 **`Actions`** 分頁，確認 `Deploy ConMed-Reconciler to GitHub Pages` 全數通過。
4. 上線後專屬展示網址：
   ```text
   https://<your-username>.github.io/clinical-trial-med-reconciler/
   ```
