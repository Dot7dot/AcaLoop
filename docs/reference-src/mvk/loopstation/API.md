<!--
SNAPSHOT: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
Content as written by the lead at 02:41 (block 110). Later edits by sub-agents, if any, were not visible.
-->
# Loopstation HTTP API（前後端合約）

伺服器：`mvk/loopstation/server.py`，只綁 `127.0.0.1:<constants.port>`（預設 8765）。全部本機，無 CDN。
時間：JSON 裡的 `at / enter / music_end / r0` 都是 **ref 秒**；畫面上顯示 **video t = ref − timing.r0**。

## 靜態
| GET | 內容 |
|---|---|
| `/` | `web/index.html` |
| `/web/<path>` | 前端檔案（js 以 `text/javascript` 送出） |
| `/fonts/<file>` | 只允許 `fonts/` 內 4 支 OFL 字型 |
| `/tokens.css` | 由 `defaults.json` 的 `ui` 產生：`:root{--bg:#14151A;...}`，再加 4 個 `@font-face`：`Montserrat`、`GenSen`、`Huninn`、`NotoTC` |
| `/files/<p>/media/<file>` | 原始素材（支援 Range） |
| `/files/<p>/proxy/<file>.mp4` | 預覽影片：**work_size 的取景**縮成一半（預設 360×640），H.264 CFR30、GOP 15、無聲（Range） |
| `/files/<p>/proxy/<file>.wav` | 預覽聲音：48 kHz mono 16-bit，已做通用清理鏈 + RMS −20 dBFS |
| `/files/<p>/proxy/<file>.peaks.json` | `{"rate":100,"dur":秒,"peaks":[0..127,...]}`，每 10 ms 一個絕對峰值 |
| `/files/<p>/renders/<file>` | 匯出成品（Range） |

## JSON API（錯誤一律 `{"error": "..."}` + 4xx/5xx）
| 方法 路徑 | 送 | 回 |
|---|---|---|
| `GET /api/state` | — | `{projects:[{name,title,artist,tracks,updated}], templates:{layouts:[...],mix:[...]}, constants:{...}, voices:[hex...], last, latency_ms}` |
| `POST /api/projects` | `{title, artist?, layout?}` | 專案 view（name 由 title 轉 slug，重複自動加 `_2`） |
| `GET /api/project/<p>` | — | 專案 view |
| `PUT /api/project/<p>` | 完整專案 JSON（可含 `_` 鍵，會被丟掉） | 專案 view |
| `POST /api/project/<p>/import?name=<檔名>&track=<key或new>&at=<ref>` | 檔案原始位元組（`Content-Length` 必填） | 專案 view（新 clip 涵蓋整支檔；`track=new` 預設，新增聲部） |
| `POST /api/project/<p>/record?track=<key或new>&at=<ref>&latency=<ms>&kind=<av或a>` | MediaRecorder 的 webm 位元組 | 專案 view（轉成 CFR30 mp4 / wav；clip.at = at − latency/1000） |
| `GET /api/project/<p>/media` | — | 只回 `_media`（輪詢 proxy 是否好了） |
| `POST /api/project/<p>/percent` | `{track, pct}`（`+50` / `-30`，Rule 8） | 專案 view |
| `POST /api/project/<p>/export` | `{draft: bool}` | `{job}` |
| `GET /api/job/<id>` | — | `{state: queued/running/done/error, progress:0..1, msg, url?, error?}` |
| `POST /api/project/<p>/frame` | `{t: video 秒}` | `{url}`：成品畫面 PNG（`render.stills`） |
| `POST /api/settings` | `{latency_ms?, last?}` | 設定（存 `projects/.loopstation.json`） |

### 專案 view = `schema.normalize(project.json)` 再加上：
- `_name`：資料夾名。
- `_layout`（`layout.view(cfg)`）：`{W,H,radius,margin,anim, lead_full:[0,0,W,H], tile:[x,y,w,h]|null,
  tracks:{key:{rect:[x,y,w,h]|null, crop:[x0,y0,x1,y1], crop_full:[...]|null, enter}}, order:[key...], lead:key|null}`
  rect 是 canvas 像素（1080×1920）；crop 是 work_size 像素（proxy 座標 = crop × proxy 寬 / work 寬）。
  `crop_full` 只有 lead 有（全螢幕時的取景）。`order` = 依 enter 排序。
- `_mixview`（`mix.preview_params(cfg)`）：`{key:{gain: 線性倍數, pan, hp, mute}}`，WebAudio 直接用，不自己算 dB。
- `_media`：`{file:{dur, w, h, video: bool, audio: bool, ready: bool, proxy, wav, peaks, error?}}`（url 或 null）。
- `_music_end`：ref 秒。

### 前端存檔規則
- 前端持有整份專案狀態；每次改動 → 推 undo 快照 → 600 ms 防抖後 `PUT`。
- `PUT` 的回應**只合併 `_` 開頭的鍵**（不要用回應覆蓋使用者剛做的編輯）。
- `import / record / percent` 的回應是新的完整狀態：先 flush 未送出的 PUT，再整份取代並推 undo 快照。

### 匯出進度協定（伺服器 ↔ `mvk render` 子行程）
`python -m mvk render <p> [--draft]` 在 stdout 印 `@progress <0..1> <訊息>`（flush），完成印 `@done <輸出路徑>`。
