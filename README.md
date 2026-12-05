# 卡諾視界 KarnaughSight

輸入布林式 → 自動化簡 → 卡諾圖 → 邏輯閘電路。純前端（Vite + TypeScript + SVG），化簡與繪圖皆由程式計算，不使用 AI。

預覽：https://archie-30.github.io/KarnaughSight/

## 目前版本 v0.2.0（階段 1）

版本號規則：大改動改前三碼，小改動在最後加一碼（顯示用，記錄在 package.json 的 `displayVersion`）。

- 布林式輸入：`'` `!` `~` 反相、`+` 或、`*` 或相鄰為且、`^` 互斥或，2–5 個變數
- Quine–McCluskey 化簡（含任意項 X），標出必要質含項
- 卡諾圖（Gray code、環繞相鄰、5 變數分兩層），可直接點格子 0 → 1 → X 編輯
- AND–OR 邏輯閘電路自動排版
- 真值表、淺色主題（左右分區：左為可編輯來源，右為結果；綠色「以此為準」標示目前全局依據）、真值表也可直接編輯、Windows 11 Fluent 風格

預留：接線工作區（階段 2）、本地 AI 解說與讀圖（階段 4–5），目前為灰色按鈕。

## 開發

```bash
npm install
npm run dev      # 開發伺服器
npm test         # 單元測試（解析、化簡、卡諾圖版面）
npm run build    # 型別檢查 + 打包到 dist/
```

## 程式結構

- `src/logic/`：`parser.ts` 布林式解析與真值表、`qm.ts` 化簡、`kmap.ts` 卡諾圖版面
- `src/ui/`：`kmapView.ts`、`circuitView.ts` 產生 SVG
- `src/main.ts`、`src/style.css`：介面與樣式
- `.github/workflows/pages.yml`：推到 `main` 自動部署 GitHub Pages
