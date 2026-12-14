# Loopstation web（原生 ES modules，無 build、無 CDN）
`index.html` → `/tokens.css` → `app.css`（表面）→ `device.css`（實體按鍵）→ `js/main.js`。後端合約見 `../API.md`；設計理由見 `../DESIGN.md`。

| 功能 | 檔案 → 函式 |
|---|---|
| 啟動、每幀迴圈、輪詢 proxy、快捷鍵 | `main.js` → `boot` `tick` `pollMedia` `KEYS` |
| HTTP 呼叫 | `api.js`（一個端點一個函式） |
| 狀態、undo/redo、600 ms 防抖 PUT（只合併 `_` 鍵） | `store.js` → `S` `edit` `begin/touch/end` `flush` `replace` `load` |
| clip 公式、split、frame_source（mirror of schema.py） | `time.js`；測試 `node web/js/time.test.mjs` |
| 預覽版面動畫、裁臉（mirror of layout.py） | `scene.js` → `scene` `cropBox` |
| 預覽 canvas、video 池、漂移校正、倒數數字 | `stage.js` → `draw` `sync` `setLive` `countdown` |
| WebAudio 播放引擎、click | `audio.js` → `play` `pause` `seek` `now` `click` |
| 節拍器 | `metronome.js` → `pump` `countIn` |
| 時間軸繪製（尺、片段、波形、音量線、播放頭） | `timeline.js` → `frame` `setZoom` `clipRect` `volY` |
| 拖曳手勢（移動/換軌、裁切、loop、音量、enter、scrub） | `gestures.js` → `hit` `gesture` `snap` |
| 軌道頭（標籤編輯、靜音、獨奏、%、刪除） | `trackhead.js` → `render` |
| 共用指令（播放、切、刪、undo、靜音、percent、專案） | `actions.js` |
| 頂列（專案選單、BPM、開關、匯出進度環） | `topbar.js` |
| 底部走帶、縮放滑桿、空狀態按鈕 | `transport.js` |
| 拖放／匯入 | `dropzone.js` → `importFiles` `pickFiles` |
| 錄音錄影、倒數、上傳 | `recorder.js` → `toggle` `start` `stop` |
| 延遲校準 | `latency.js` → `calibrate` |
| icon、tooltip、toast、token 讀取 | `ui.js` |

## 新增一個按鈕（模板）
1. `index.html` 放：
   `<button id="b-xxx" class="ib" type="button" aria-label="名稱" data-tip="名稱" data-key="X"><svg class="ic"><use href="/web/icons.svg#i-xxx"/></svg></button>`
   （沒有快捷鍵就省略 `data-key`；不要加任何按鈕文字。）
2. 指令寫成 `actions.js` 裡的一個 `export function xxx()`；要改專案就包在 `edit((p) => { ... })` 裡（自動 undo + 存檔）。
   音量一律送 `sendPercent(track, pct)`（Rule 8），不要在前端改 `vol`。
3. 在負責那一區的模組（`topbar.js` / `transport.js`）的 `init()` 加 `$('#b-xxx').addEventListener('click', A.xxx)`；
   開關狀態在該模組的 `sync()` 用 `.on` + `aria-pressed` 反映。
4. 有快捷鍵就在 `main.js` 的 `KEYS` 加一行（小寫鍵名）。
5. 新樣式只用 `var(--token)`（`/tokens.css`，來源 `../defaults.json`），不寫 hex / px。
6. `node --input-type=module --check < js/xxx.js` 做語法檢查；每檔 < 300 行。

