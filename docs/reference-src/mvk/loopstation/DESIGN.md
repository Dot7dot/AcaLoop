# Loopstation 設計決策（v1，多角色討論結論）

> 參與：架構工程師、音樂製作人、UI/UX 設計師、媒體工程師、音樂人、token 顧問。
> 改功能前先看 `FILEMAP.md`（功能→檔案）。這份只記「為什麼」。

## 1. 路線
- **本機網頁 App**：`.\mvk loopstation [project]` 啟動 Python stdlib `ThreadingHTTPServer`（只綁 127.0.0.1，自寫 HTTP Range），自動開瀏覽器。
  零新套件、零 CDN、零 build step；前端是原生 ES modules。
- 錄音／錄影在瀏覽器（getUserMedia + MediaRecorder），存回本機、ffmpeg 轉 CFR 30fps mp4。素材永不離開本機（Rule 9）。

## 2. 單一真相來源（硬連結）
| 什麼 | 唯一定義處 | 誰引用 |
|---|---|---|
| 專案格式、預設值、v1→v2 轉換、片段時間公式 | `mvk/schema.py` | CLI、引擎、伺服器；前端只吃正規化後 JSON |
| 版面幾何（格子、lead、彈入動畫、裁臉） | `mvk/layout.py` | 引擎；伺服器把算好的方框放進 `_layout` 給前端 |
| 「提高/降低 X%」(Rule 8) | `mvk/schema.py`（`apply_percent`、`vol_mult`） | 引擎、伺服器、前端只送百分比 |
| 混音鏈 | `mvk/mix.py` | 引擎、伺服器（預覽音訊） |
| 設計 token、聲部色、UI 常數 | `mvk/loopstation/defaults.json` | 伺服器產生 `/tokens.css`；Python 主題預設 |
| Icon | `mvk/loopstation/web/icons.svg`（sprite，`<use href="#i-xxx">`） | 前端 |
| 匯出畫面 | `mvk/render.py`（**唯一**合成引擎，`mvk render` 和 Loopstation 共用） | — |

## 3. 模板
- `templates/layouts/*.json`：版面（grid_lead＝主唱先全螢幕再縮 2×2；grid＝等分格）。新增版面＝新增一個檔。
- `templates/mix/*.json`：混音預設（acapella、lead_forward、bass_heavy、dry_close、hall）。
- `templates/project.json`：新專案骨架。
- `.claude/skills/loopstation/SKILL.md`：給 agent 的流程與不變量；`FILEMAP.md`：功能→檔案。

## 4. 資料模型（project.json v2，向下相容）
- `track` = 聲部（標籤、顏色、格子、混音）；`track.clips[]` = 片段。
- clip：`{"id","file","in","out","at","loops"}`。`at` = 片段在 ref 時鐘的起點；`in/out` = 檔案內秒數。
  時間軸長度 = (out−in)×loops；`own(ref) = in + ((ref−at) mod (out−in))`。
- 舊專案沒有 clips：`schema.normalize` 推出一個**涵蓋整支原檔**的 clip（at = −off_total、in = 0、out = 檔長），`mvk render` 結果不變。
- `track.enter` 只管「畫面彈入落定點」與「音訊在 enter − audio_lead 打開」；沒有 enter 時 = 第一個 clip 的 at + audio_lead。clip 只管「播哪段素材」。
- v2 的 `track.file / off` 由第一個 clip 推出（own = ref + off），只給分析指令（ranges、align…）用；`align --write` 改的是 clip.at。
- `tempo: {bpm, beats, anchor}`，bpm=0 表示關閉；有 bpm 時顯示小節格線並吸附，存檔仍存秒。
- 音量：`vol` 是乘數清單（Rule 8 累乘），`vol_history` 留紀錄；UI 顯示 %，旁邊小字顯示淨 dB。
- mute 寫入檔案；solo 只在預覽，不寫入。

## 5. 預覽 vs 匯出
- 匯入時產生 **proxy**：360×640（work_size 取景縮一半）H.264 CFR30、GOP 0.5 s（快速 seek）、HDR→tonemap、旋轉烘進去；**清理過的 wav**（highpass+afftdn+compressor+RMS −20 dBFS）；**peaks.json**（每 10 ms 一個峰值）。
- 預覽：video 全部 muted，聲音由單一 AudioContext 播（AudioBufferSource → hp Biquad → Gain → StereoPanner → master limiter）。音訊時鐘為主，video 差 >40 ms 調 playbackRate、>150 ms 才 seek。
- 匯出：沿用 PIL 合成（預覽與成品同一套版面公式），改成**片段感知 + 多行程分段平行渲染 + concat**；draft = 15 fps + ultrafast。音訊沿用 numpy 混音 + 2-pass loudnorm。
  - 第二輪修正（架構師＋媒體工程師）：每支原檔先轉一次快取「工作檔」（work_size、CFR、SDR、短 GOP），worker 只讀工作檔；
    worker 是子行程 `mvk render --range a:b`（不用 multiprocessing，伺服器掛掉也能收尾），4 個 worker × x264 `-threads 2`；
    段界切在**整數幀**；所有段 x264 參數一致、`-g 30 -keyint_min 30 -sc_threshold 0`、只含畫面，`concat -c copy` 後一次 mux 音訊；
    讀取器以 clip 為單位，loop 回捲/切段時重新 seek；音量光環的 env 全域算一次傳給各段。
- 預覽聲音是**近似**（afftdn 在 proxy 裡先做，hp/音量/pan 在 WebAudio 補），成品以匯出為準；WebAudio 參數由後端 `_mixview` 提供，不在 JS 重算。
- 上傳（匯入／錄音）依 Content-Length 以 1 MB 區塊寫檔；MediaRecorder 的 webm 一律先轉 CFR 再計算 clip.at。

## 6. 錄音
- 一律建議戴耳機；echoCancellation/noiseSuppression/autoGainControl 全關。
- 倒數 3-2-1（畫面數字）；節拍器 click 只在耳機監聽，**永不進入匯出**（Rule 7）。
- 延遲校準一次存 `latency_ms`（設定），錄完 clip.at 往前補償。
- 每次錄音是新檔（take），不覆寫舊檔。

## 7. UI（UI/UX 設計師）
- 純白立體（2026-12 改版，取代原本的深色）：
  - 五色：blush #EDAFB8、peach #F7E1D7、stone #DEDBD2、sage #B0C4B1、slate #4A5759（文字）。
  - 強調色是深 sage #729475，錄音色是深 blush #D9707E。
  - 深度 token：`sh-raise`／`sh-press`／`sh-inset`／`sh-float`。
  - 實體按鍵 token：`dome-*`、`led*`、`glow-*`、`sh-slot`。
  - 按鍵與走帶的樣式寫在 `web/device.css`，表面的樣式寫在 `web/app.css`。
  - 空專案的預覽框畫成淺色凹井；有軌道之後，預覽改用 `video_theme` 的顏色，和匯出成品一致。
- 版面：頂列（專案、匯入、錄製｜匯出）、左側 9:16 預覽、右側軌道時間軸、底部走帶。
- 守則：①不新增按鈕文字，一律 icon + aria-label + tooltip（名稱＋快捷鍵）；②顏色/間距/圓角/字級/動效只用 `tokens.css` 變數；③每個操作 ≤2 步，不加彈窗。
- 手勢：拖片段＝移動/換軌；拖邊緣＝裁切；S＝在播放頭切開；右下 ⟲ 握把往右拉＝loop；片段內水平細線上下拖＝音量（顯示 +30%）。

## 8. MVP
必做：開/存專案、匯入、同步預覽、移動/裁切/切段/loop、每軌音量(%)/靜音/獨奏、波形、錄音錄影、匯出（draft/正式）、undo/redo、BPM 格線（選用）。
延後：EQ/降噪 UI、自動對齊按鈕（包 `mvk align`）、臉部裁切拖曳、音量自動化曲線、16:9/1:1 版面、punch-in。
