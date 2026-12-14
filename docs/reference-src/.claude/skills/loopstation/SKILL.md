---
name: loopstation
description: Use when the creator wants to open or use the Loopstation (本機網頁剪輯台), change its UI or features, or cut an a cappella / 阿卡貝拉 music video with it (timeline, clips, recording in browser, percent volume, export). Triggers on "Loopstation", "loopstation", "打開剪輯台", "改 Loopstation 介面", "錄音錄影剪輯", "用網頁剪阿卡貝拉". Not for pure command-line project edits (use acapella-video).
---

# Loopstation

本機網頁剪輯台（`mvk/loopstation/`）：時間軸、預覽、瀏覽器錄音錄影、匯出。只綁 127.0.0.1，素材不離開本機（Rule 9）。

## 啟動
- `.\mvk loopstation [project]`，或雙擊 `Loopstation.cmd`。
- 網址 http://127.0.0.1:8765（port 在 `mvk/loopstation/defaults.json` 的 `constants.port`）。會自動開瀏覽器。
- 專案名以 `_` 開頭的是測試專案，**不會出現在清單**。

## 不變量（改之前先記住）
- 單一真相來源（見 `DESIGN.md` §2）：專案格式與時間公式 `schema.py`；版面 `layout.py`；混音 `mix.py`；設計 token 與常數 `defaults.json`；匯出合成 `render.py`（CLI 與 Loopstation 共用）。
- 前端只吃正規化後的 JSON；JS 裡的 `time.js`、`scene.js` 是 Python 的 mirror，改 Python 公式就必須同步改 JS。
- **Rule 6**：字型只用 `fonts/` 的開源字型，程式走 `mvk.fonts.load_pil_font`。
- **Rule 7**：不新增音效；節拍器只在耳機監聽，永不進匯出；聲部彈入落定點 = 音訊 entry。
- **Rule 8**：音量只能用百分比累乘（`apply_percent`），前端送 `sendPercent`，不直接改 `vol`；每次改動寫進 `vol_history`。
- **Rule 9**：創作者錄音是私人資料，不上傳任何外部服務。
- 改了 `project.json` 相關欄位，把理由寫進該軌的 `why_enter` 或 `vol_history`。

## 改功能的流程
1. 先查 `mvk/loopstation/FILEMAP.md`，找「我想改…」對應的檔與函式。
2. 只讀相關檔的相關段落（用 `Grep -n` 找行號，再 `Read` offset/limit）。不要整檔讀大檔。
3. 改動；JS 每檔保持 < 300 行，新樣式只用 `var(--token)`。
4. 驗證（下面），通過才交付。

## 免瀏覽器的驗證指令
- 時間公式與 JS mirror：`node mvk/loopstation/web/js/time.test.mjs`
- JS 語法：`node --input-type=module --check < mvk/loopstation/web/js/xxx.js`
- 時間軸與音量數字：`.\mvk timeline <p>`
- 畫面（版面、彈入）：`.\mvk frame <p> <t...>`，再用 Read 看 `renders/frames/` 的 PNG
- 快速成片：`.\mvk render <p> --draft`（15 fps ultrafast，30 秒 8 軌約 30 秒；正式版約 66 秒，第一次要多約 40 秒建工作檔）
- 測試一律用 `_` 開頭的專案（例：複製 project.json 到 `projects/_test_x/`，`media_dir` 指回原專案的 media），不要動創作者的專案與 renders。
- 只有在改了畫面或互動、而上面都無法確認時，才開瀏覽器看。

## 變更請求模板
請創作者（或自己）寫清楚三欄，再動手：
- **目標**：要達到什麼（例：「匯出按鈕進度環改成 3 秒內顯示」）
- **檔案**：從 FILEMAP 查到的檔與函式
- **驗收標準**：用哪個驗證指令、預期輸出是什麼

## 反模式
1. 在 JS 裡重算混音或版面方框：這些由後端給（`_mixview`、`_layout`）。
2. 只改 Python 公式不改 `time.js`，或改了不跑 `time.test.mjs`。
3. 為了省事在 CSS 寫死 hex/px，或在前端直接改 `vol`，繞過 Rule 8 與 `sendPercent`。

