# hot-word 接手紀錄

## 目標與使用情境

- 產品：《傳話炸彈 Hot Word》(`v002 · Beta`)，面對面聚會「傳手機接力」零設定派對炸彈遊戲。
- 主要裝置：行動裝置直握單手優先（iPhone / Android），並完整支援 iPad 與桌機滑鼠／鍵盤操作（`Space`/`Enter` 開始與傳遞、`M` 靜音、`P` 暫停、`?` 說明、`Ctrl/⌘+S` 下載離線檔）。
- 核心張力：隨機隱藏倒數（快 `10–22s`、中 `18–45s`、慢 `30–60s`），不顯示剩餘秒數與進度條；WebAudio 低音心跳「咚—咚—」隨剩餘比例非線性加速並加入 ±6% 微抖動，搭配螢幕脈衝紅光。
- 題庫：內建 120 題中英雙語精選題庫（日常破冰、吃貨夜市、職場辛辣、動漫流行各 30 題），採不重複洗牌袋（shuffle bag），支援於「？」貼入自訂題目（僅存本機）。
- 結算與分享：爆炸全螢幕震動（支援 `prefers-reduced-motion`）＋揭示實際秒數與傳遞次數＋10 格互動懲罰轉盤＋戰報分享（含 360ms 防誤觸保護）＋ 0.3 秒內無縫下一輪。

## 施工前查核與適用條件

- 查核日期：2026-12-26（v002 評審團 Top 3 與關鍵 Bug 修繕）。
- 規範依據：`webapp-kit` 最新 `AGENTS.md`、`design.md`、`languages.md`、`legal.md`、`publishing.md`、`docs/TASTE.md`，以及 `R098`（Top Layer Toast）、`R099`（破壞性操作 Undo）、`R100`（手機首屏與 44px 熱區）。
- 公開標記：`v002 · Beta`（`version.js` 為 `const RELEASE = 'v002';`，頁首顯示 `v002 · Beta` 與純文字不可點擊 `by TaiOne`）。
- 本次 v002 修繕摘要（依 `docs/REVIEW.md`）：
  1. **結算頁主軸與防誤觸（Top 1）**：爆炸後 480ms 自動啟動懲罰轉盤；底部主操作列採固定雙主鈕，未出結果前主視覺焦點給「轉懲罰輪盤」且「再來一輪」受 360ms 防誤觸鎖定，懲罰落地後主視覺焦點轉給「再來一輪」並高亮「分享戰報」；手機轉盤縮至 `min(54vw, 192px)` 並精簡間距確保一屏免捲動。
  2. **解除靜音誤殺震動、首頁分類鎖死與鍵盤劫持（Top 2 & 關鍵 Bug）**：`vibrate()` 改為獨立受 `settings.vibrate` 控制；移除會鎖死首頁按鈕的「只用自訂」開關，改為有存自訂題時於首頁動態顯示可自由點選／切回的「自訂題庫 (N)」chip（舊存檔 `customOnly` 自動無痛遷移）；自訂題庫輸入框偵測未儲存變更、關閉「？」時自動儲存草稿，清空自訂支援 R099 5 秒 Top Layer Toast Undo；點擊 `#muteBtn` 後主動 `blur()`，遊戲中按 `Space`/`Enter` 不再被輔助鈕劫持，並為 `passBomb()` 加入 150ms 防誤觸連點節流。
  3. **頂欄極簡與暫停換題（Top 3）**：將低頻 `#language` 下拉選單從 `.topbar` 收進「？」偏好設定區；在 `#pausedOverlay` 補上「換一題」救場按鈕（補齊 18 語系 `skipPromptBtn`、`customCategory`、`undoLabel`）；`#toast` 升級 `popover="manual"`（R098）。
- 測試結果（v002）：`node --test tools/verify.mjs` 19/19 PASS、`stability-lint hot-word` 0 error / 0 warn、`stability-smoke hot-word` 5/5 gates PASS。
- R020 無聲音訊防休眠：嚴格遵守；WebAudio 僅在首次使用者互動後建立，僅於遊戲進行中播放離散心跳音，無任何持續無聲訊號。
- R053 分享按鈕歸類：互動／成果型聚會遊戲 → 結算畫面提供「分享戰報」，並於「？」頂端提供「分享遊戲連結」。
- R042 作者署名與清單連結：頂部同列純文字 `by TaiOne`；「？」頁尾附 `https://peterkuo.github.io/webApps/` 原生連結（`offline.html` 轉為純文字網址以維持單檔無 `href=` 契約）。
- 語系例外說明：殼層與說明維持完整 18 語系與 `tools/directory-names.json`；內建題庫與懲罰項目於 `Beta` 版原生支援 `zh-TW` 與 `en`（其他語系顯示英文題文）。
- `touch-action: none`：套用於 `#startBtn`、`#passBtn`、`#nextRoundBtn`、`.wheel-stage` 與 `.wheel-hub`，防止高速連點誤觸縮放或捲動，同時保留題目文字與說明區之自由選字與捲動。

## 檔案分工、資料保存與離線機制

- `index.html`：語意化三視圖（準備／進行與暫停／爆炸結算）、`?` 說明與自訂題庫彈窗、Toast 與全域錯誤提示。
- `style.css`：Warm stone + vermilion 極簡實體工具風格、無 `url()` / `@import`、桌面 `1280×800` 與手機 `390×844` 零水平溢位、頂端安全區留白（`env(safe-area-inset-top) + var(--top-gap)`）、`prefers-reduced-motion`。
- `prompts.js`：5 類入口與 120 題中英雙語題庫（`BUILTIN_PROMPTS`）。
- `engine.js`：純邏輯模組（瀏覽器全域與 Node CommonJS 雙用）— 節奏區間、洗牌袋、加速心跳曲線、微抖動、自訂題庫解析去重、轉盤角度數學、戰報格式化、含 `schemaVersion: 1` 的容錯 `localStorage` 讀寫。
- `app.js`：WebAudio 合成器、震動回饋、rAF 心跳與脈衝迴圈、`visibilitychange` 自動暫停、轉盤動畫、分享與鍵盤快捷鍵。
- `locales.js`：完整 18 語系介面與說明字典。
- `site.js`：保留 GoatCounter 固定路徑 `/hot-word/`（僅正式站線上頂層可見時送出一次）；`canApplyUpdate()` 已改為保護進行中與暫停中之回合，同時兼容 `verify.mjs` 獨立測試環境。
- `sw.js`：已納入 `./prompts.js` 與 `./engine.js`，隔離 `browser` / `manual` 快取。
- `tools/icons.mjs`：純 Node.js 4× 超採樣產生原創炸彈心跳 PNG 圖示（180/192/512）。
- `tools/offline.mjs`：打包單檔 `offline.html`，將頁尾 `moreApps` 外部連結轉為純文字網址以維持零 `href=` 驗證。
- `tools/directory-names.json`：已填妥 18 語系公開顯示名稱。
- 移除 `.github/workflows/verify.yml`：本機 `gh` 權杖無 `workflow` scope，依指示移除以免阻擋推送。

## 正式站瀏覽統計

- GoatCounter 固定路徑 `/hot-word/`，固定標題 `hot-word`，排除網址參數、片段、自訂題目與遊戲操作；本機預覽、離線與下載檔不計數。

## 公開目錄與共用清單狀態

- 本機清單：已執行 `node tools/catalog.mjs --add hot-word "Hot Word"`（發布後交由主排程處理）。
- `webApps` 公開目錄：本次依指示**未修改**，交由主排程對話統一處理。

## 開發、測試與預覽指令

```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

## GitHub 儲存庫與發布狀態

- 目標儲存庫：`https://github.com/peterkuo/hot-word`（`main` 分支根目錄發布）。
- 正式網址：`https://peterkuo.github.io/hot-word/`。
- 實際提交與 Pages 狀態見最終回報與 `git log`。

## 已知限制與實機待測項目

- iOS Safari 不支援 `navigator.vibrate`，需依賴聲音與紅光脈衝提示。
- iOS 實體靜音鍵會將 WebAudio 靜音；「？」內已明列提醒與「試聽心跳」按鈕。
- 實機待測：iPhone Safari／主畫面頂端安全區清晰度、單手連拍傳遞手感、螢幕鍵盤開啟時「？」自訂題庫輸入框捲動、Android Chrome 震動體感。
- `Beta` 轉正前可評估：補齊其餘 16 語系題庫或擴充懲罰自訂功能。

- 2026-12-27 (v003): 依 R105/R154 補齊 `[hidden] { display: none !important; }` / `#toast:not(:popover-open):not(.show)` 防護，`stability-lint` 0 錯誤與 `stability-smoke` 8/8 通過。
