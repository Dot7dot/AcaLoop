# Loopstation 功能 → 檔案對照

> 行號是約略值（2026-12 時點）。路徑從專案根目錄算起。為什麼這樣設計見 `DESIGN.md`；前後端合約見 `API.md`；前端模組一覽見 `web/README.md`。

| 我想改… | 檔案:函式（約略行號） | 注意 |
|---|---|---|
| 專案格式、預設值、v1→v2 轉換 | `mvk/schema.py`: `normalize` L239, `_fill` L219, `new_project` L292 | 新專案骨架在 `templates/project.json`，改預設要兩邊同步 |
| clip 時間公式 | `mvk/schema.py`: `clip_own` L76, `clip_len` L68, `frame_source` L93 | 前端 mirror 在 `time.js` `clipOwn` L43 / `clipLen` L38 / `frameSource` L60，必須一起改 |
| Rule 8 音量（%） | `mvk/schema.py`: `vol_mult` L142, `track_gain_db` L149, `apply_percent` L155 | 前端只送百分比 `actions.js` `sendPercent` L91 → `api.py` `_percent` L207；不在前端改 `vol` |
| 版面幾何（格子、lead、裁臉） | `mvk/layout.py`: `Spec` L31, `crop_box` L112, `view` L128 | 1080×1920；結果經 `_layout` 送前端 |
| 彈入動畫（ANIM、緩動、落點） | `mvk/layout.py`: `state` L92, `ease_io` L14, `ease_back` L18 | 預設 `anim` 0.38 在 `defaults.json`；落點 = 音訊 entry（Rule 7.2） |
| 預覽版面（前端） | `web/js/scene.js`: `scene` L40, `cropBox` L12 | 純 mirror，改 Python 要同步 |
| 混音鏈 | `mvk/mix.py`: `chain_for` L28, `COMP` L23, `DEFAULT_ROOM` L22, `build_mix` L149, `master` L186 | 改鏈＝改匯出與預覽近似，聽感要重驗 |
| 混音預設（新增） | `templates/mix/*.json` + `mvk/schema.py` `apply_mix_preset` L304 | 新增＝新增一個 json 檔，不改程式 |
| 版面模板（新增） | `templates/layouts/*.json` + `mvk/schema.py` `grid_cells` L194 | 目前 `grid_lead`（需 lead）與 `grid` |
| 匯出畫面合成 | `mvk/render.py`: `compose` L207, `Assets` L173, `fade` L159 | 唯一合成引擎，`mvk render` 與 Loopstation 共用 |
| 匯出速度、x264、分段 | `mvk/render.py`: `X264_COMMON` L37, `_x264` L484, `render` L523, `render_segment` L493 | 4 worker 子行程、`-threads 2`；draft = 15 fps ultrafast；段界切整數幀；所有段參數必須一致 |
| 工作檔快取（匯出前置） | `mvk/render.py`: `work_file` L266, `ensure_work_files` L311 | worker 只讀工作檔（work_size、CFR、短 GOP） |
| 匯出進度協定 | `mvk/loopstation/jobs.py`: `_run` L53, `start_export` L36, `get` L47；`mvk/render.py` `_emit` L42 | stdout 印 `@progress` / `@done`，見 `API.md` |
| 匯出按鈕（進度環） | `web/js/topbar.js`: `runExport`、`ring` L88；`index.html` `#b-export` | 只用 icon + aria-label，不加文字 |
| 預覽 proxy（影片） | `mvk/loopstation/media.py`: `ensure_proxy` L197, `_build` L212, `_make_mp4` L231 | 360×640（= work_size 取景縮一半）CFR30、GOP 15 |
| 預覽聲音（wav） | `mvk/loopstation/media.py` `_make_wav` L254；`mvk/mix.py` `make_preview_wav` L217 | 48 kHz mono，已做通用清理 + RMS −20 dBFS |
| 峰值波形 | `mvk/loopstation/media.py` `_make_peaks` L269；`web/js/timeline.js` `peakData` L72, `wave` L162 | 每 10 ms 一個峰值（`peaks_rate` 100） |
| HTTP 端點、路由 | `mvk/loopstation/server.py` `_handle` L158, `_static` L134；`api.py` `route` L238 | 只綁 127.0.0.1；合約寫在 `API.md`，改了要更新它 |
| Range（串流） | `mvk/loopstation/server.py` `_file` L98（Range 解析 L105–117） | video seek 依賴它，別把 206 改掉 |
| 按鍵外觀（凸起/按下/LED/錄音圓頂/LCD/推桿/匯出環） | `web/device.css`；LED 標記 `<i class="led">` 在 `index.html`、`trackhead.js` | 表面（頂列、選單、輸入框、時間軸、空狀態、toast）在 `web/app.css` |
| tokens.css、設計 token | `mvk/loopstation/defaults.json` `ui`；`server.py` `tokens_css` L30 | 唯一來源是 defaults.json；樣式只用 `var(--token)`，不寫 hex/px |
| 聲部色、Python 主題、常數 | `defaults.json` `voices` / `video_theme` / `constants`；`schema.const` L35 | 改值只改 defaults.json |
| icon | `web/icons.svg`（sprite）；`web/js/ui.js` `icon` L19, `iconButton` L32, `setIcon` L29 | `<use href="/web/icons.svg#i-xxx">`；預覽 `icons-preview.html` |
| 預覽畫面（canvas） | `web/js/stage.js`: `draw` L154, `tile` L123, `pill` L102, `noVideo` L90 | video 池與漂移校正在 `sync` L44（`drift_soft`/`drift_hard`） |
| 預覽音訊（WebAudio） | `web/js/audio.js`: `play` L46, `schedule` L78, `addClip` L120, `click` L145 | 參數來自 `_mixview`（`mix.py` `preview_params` L209），不在 JS 重算 |
| 時間軸手勢 | `web/js/gestures.js`: `hit` L12, `snap` L40, `gesture` L55, `init` L142 | 移動/換軌、裁切、loop（右下 ⟲）、音量（上下拖） |
| 時間軸繪製 | `web/js/timeline.js`: `frame` L252, `drawClip` L119, `xOf` L12 | 尺標顯示 video t = ref − r0 |
| 快捷鍵 | `web/js/main.js`: `KEYS` L55, `onKey` L59 | 鍵名小寫；新增一行即可 |
| 錄音錄影 | `web/js/recorder.js`: `toggle` L27, `start` L66, `stop` L113；`mvk/loopstation/media.py` `convert_recording` L147；`api.py` `_record` L186 | 每次錄音是新檔；webm 先轉 CFR 再算 at |
| 節拍器 | `web/js/metronome.js`: `pump` L11, `countIn` L23 | click 只在耳機監聽，**不進匯出**（Rule 7） |
| 延遲校準 | `web/js/latency.js`: `calibrate` L17, `analyse` L59；`topbar.js` `#b-lat` | 結果存 `latency_ms`；錄音時 at 往前補償 |
| 匯入 / 上傳 | `web/js/dropzone.js` `importFiles` L61；`api.py` `_import` L167；`media.py` `save_stream` L54 | 1 MB 區塊寫檔，依 Content-Length |
| 狀態、undo、防抖存檔 | `web/js/store.js`: `edit` L74, `flush` L109, `replace` L127, `load` L143 | PUT 回應只合併 `_` 鍵，不覆蓋使用者編輯 |
| 軌道頭（標籤、靜音、獨奏、%） | `web/js/trackhead.js` `render` L86, `row` L69 | 獨奏只在預覽，不寫檔 |
| 字型 | `mvk/fonts.py` `load_pil_font` L27；`server.py` `/fonts/` | Rule 6：只用 `fonts/` 裡的 OFL 字型，程式一律走 `load_pil_font` |

## JS 中 mirror Python 的地方（改 Python 必須同步改 JS）
- `web/js/time.js` ↔ `mvk/schema.py`：clip 公式（`clipOwn`/`clipLen`/`clipEnd`）、`splitClip`、`frameSource`、`volMult`/`netGain` ↔ `vol_mult`/`track_gain_db`、`trackEnter` ↔ `track_enter`、`musicEnd` ↔ `music_end`、`CONST` ↔ `defaults.json` constants。
- `web/js/scene.js` ↔ `mvk/layout.py`：`easeIo`/`easeBack`、`cropBox`、`scene`（= `state`）。
- 改完 Python 公式後必跑：`node mvk/loopstation/web/js/time.test.mjs`（測試會同時呼叫 Python 與 JS，比對結果）。
- 不是 mirror、不要在 JS 重算的：混音參數（`_mixview`）、版面方框與取景（`_layout`）。

