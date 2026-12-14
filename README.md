# AcaLoop

**AcaLoop** 是一個可以安裝到手機主畫面的網頁 App（PWA），讓你在手機上一個人錄出直式（9:16）阿卡貝拉多聲部音樂影片：錄音／錄影、疊聲部、對齊、剪裁、調音量、混音，到匯出 1080×1920 成品，全部在手機上完成，檔案不會上傳到任何伺服器。

*English: AcaLoop is an installable mobile web app (PWA) for making one-person a cappella multitrack vertical (9:16) music videos entirely on your phone. No server, no upload, no build step.*

<p>
<img src="docs/screenshots/main.jpg" width="220" alt="主畫面">
<img src="docs/screenshots/recording.jpg" width="220" alt="錄製中">
<img src="docs/screenshots/preview-2cells.jpg" width="124" alt="兩格預覽">
</p>

## 在手機上打開

啟用 GitHub Pages（Settings → Pages → Source 選 `main` 分支、`/(root)`）後，網址格式為：

```
https://<你的 GitHub 帳號>.github.io/AcaLoop/
```

例如 `https://dot7dot.github.io/AcaLoop/`。第一次開啟後，之後沒網路也能開（Service Worker 會快取程式）。

### 加到主畫面

- **iPhone／iPad（Safari 16.4 以上）**：用 Safari 開啟網址 → 點下方分享鈕 → 「加入主畫面」。從主畫面開啟會是全螢幕 App。
- **Android（Chrome）**：開啟網址 → 右上角選單 → 「安裝應用程式」或「加到主畫面」。

> 一定要用 **https** 網址（GitHub Pages 本來就是），瀏覽器才允許使用相機與麥克風。

## 使用前先記得

1. **戴上耳機。** 疊聲部時，已錄好的聲部與節拍器要從耳機播出，否則會被麥克風錄進去。第一次開啟 App 也會提醒。
2. **校準延遲。** 手機的錄音一定有延遲（藍牙耳機更大）。點上方碼錶鍵 → 拔掉耳機、麥克風靠近喇叭、保持安靜 → 「開始校準」。會播放 4 聲點擊並偵測，結果（毫秒）會存起來，之後每次錄音都會自動往前補償。換麥克風、耳機或藍牙裝置後請重做。超過 150 ms 通常是藍牙耳機，建議改用有線耳機。
3. 直拿手機、臉放在畫面中上方；第一個錄的聲部會成為大格主唱，所以**先錄主唱**。

## 製作流程（8 步）

1. **紙上排好聲部**：最多 8 格最好看，想好每個聲部何時進來與 BPM。
2. **建專案、校準延遲**：點左上專案名稱 → 新增專案。設定 BPM，開節拍器（只在耳機聽得到，不會進成品）。吸附預設開啟。
3. **錄主唱**：回到開頭，按粉紅錄製鍵，選「相機」（錄影＋錄音，前鏡頭）或「麥克風」（只錄音）。有 BPM 時倒數一小節，否則 3 秒。再按一次停止。也可以用匯入鍵選影片／音訊（可一次選多個，每個檔案成為一個新聲部；有選取聲部時第一個檔案放進該聲部）。
4. **疊其他聲部**：錄的同時會從耳機播出已錄好的內容。點時間軸最下方「＋ 新聲部」取消選取，下一次錄製就是新聲部；若選了某個聲部，則錄進該聲部（重錄）。連點或長按聲部名稱可改英文／中文標籤、換角色。
5. **對齊與彈入時間**：選取片段後拖動即可移動，會吸附播放頭、片段邊緣與拍子。拖每軌左上的菱形，決定該格何時彈出。
6. **剪裁與循環**：拖片段兩端的把手裁切、剪刀在播放頭切開、右下 ⟲ 往右拖重複（低音、節奏很好用）。
7. **用百分比調平衡**：上下拖片段裡的細線調音量（顯示 +30%／−20%，可累乘並保留紀錄），連點細線回到 100%。M 靜音、耳機鍵獨奏。「編排」鍵可選主唱、版面（主唱大圖／均分格）、混音預設（阿卡貝拉、主唱突出、厚低音、乾聲近距離、大廳殘響）與影片配色。
8. **先出草稿，再匯出成品**：閃電鍵是 540×960、15 fps 的草稿（檔名 `_draft`）；綠色圓鍵是 1080×1920、30 fps 成品，圓環顯示進度。

### 手勢速查

| 動作 | 手勢 |
|---|---|
| 選聲部、移動播放頭 | 點空白處 |
| 平移時間軸 | 一指拖空白處 |
| 縮放 | 兩指捏合（或 ＋／－ 鍵） |
| 拖動播放頭 | 在刻度尺上拖曳 |
| 移動片段 | 選取後拖曳，或長按片段直接拖 |
| 裁切／循環／音量 | 選取片段後拖兩端／右下 ⟲／細線 |
| 編輯聲部 | 連點或長按聲部名稱 |
| 刪除聲部 | 點垃圾桶，3 秒內再點一次確認 |

外接鍵盤時：Space 播放、Home 回開頭、R 錄製、S 切開、Delete 刪片段、L 循環、M 靜音、＋／－ 縮放、←／→ 逐格、Ctrl+Z／Ctrl+Y 復原／重做。

## 匯出與分享

匯出完全在手機上進行：先用 Web Audio 離線混音（降噪、每軌高通／EQ／壓縮、依預設加殘響、淡出），以 K 加權的積分響度（類 LUFS）量測並正規化到約 −14 LUFS，再加上峰值限制器；接著把畫面逐格畫在 canvas 上，與混好的音訊一起即時錄製成影片。

完成後可按「分享／存到相簿」（iPhone 在分享選單選「儲存影片」即可進相簿），或「下載」。匯出過的影片會留在專案裡（「編排」最下方），可再次分享或刪除。

## 已知限制

- **匯出是即時的**：影片多長就要等多久（再加混音時間）。匯出時請保持螢幕開啟、不要切到別的 App；背景分頁會被系統暫停。
- **瀏覽器差異**：iOS Safari 錄出的是 mp4（H.264/AAC），Chrome 通常是 webm，匯出的成品格式隨瀏覽器而定（iPhone 為 mp4，可直接存進相簿；部分 Android／桌機為 webm，社群軟體可能要先轉檔）。iOS 可能忽略「關閉降噪／自動增益」的設定。
- **響度為近似**：LUFS 與峰值限制器是自己實作的近似版（取樣峰值，不是完整的 true peak 過取樣）。
- **同時解碼多個影片**：8 個聲部同時播放在舊手機上可能掉幀；預覽掉幀不影響匯出內容的音訊，但匯出是即時擷取，太卡時成品也會掉幀。
- **儲存空間**：專案與素材存在瀏覽器的 IndexedDB。iOS Safari 若很久沒開啟、又沒有加到主畫面，系統可能清掉資料，請把完成的影片存到相簿。App 會要求「持久儲存」，但不保證會被允許。
- 預覽聲音是近似（只有高通、音量、聲像與限制器），完整的降噪／EQ／壓縮／殘響／響度只在匯出時套用。
- 循環片段的右緣裁切：會把總長度平均分給每一圈（而不是只改單圈）。
- 尚未做：穿插錄音（punch-in）、同一軌多 take 切換、自動對齊、臉部裁切位置拖曳、音量自動化。

## 開發

沒有 build step、沒有執行期相依套件：純靜態檔（HTML、CSS、ES modules），`index.html` 在根目錄。

```bash
npm run serve        # 等同 python3 -m http.server 8080，開 http://localhost:8080/
node --test          # 單元測試（時間／吸附／版面／LUFS／混音預設／schema 等純邏輯）
node tests/e2e/run.mjs   # 端到端測試，見下
```

### 端到端測試（Playwright）

需要已安裝 Playwright 與 Chromium（`npm i -D playwright && npx playwright install chromium`，或用環境預裝的版本；也可用 `PLAYWRIGHT_PATH` 指定 playwright 模組路徑）。先啟動本機伺服器，再執行：

```bash
python3 -m http.server 8080 &
node tests/e2e/run.mjs            # 預設 http://localhost:8080/
node tests/e2e/run.mjs http://localhost:8080/
```

腳本以手機尺寸（390×780）的 Chromium、假相機與假麥克風（`--use-fake-device-for-media-stream`）依序：建立專案 → 相機錄第一個聲部 → 麥克風錄第二個聲部 → 移動片段 → 調音量 → 復原／重做 → 匯出草稿；並檢查沒有 console 錯誤、匯出的 blob 大小不為 0，且在 `docs/screenshots/` 產生截圖。設定 `E2E_SAVE=/path/out.mp4` 可把匯出的檔案存下來檢查。

### 程式結構

| 路徑 | 內容 |
|---|---|
| `js/core/` | 純邏輯（可用 `node --test` 測）：`time` 片段／音量／節拍、`snap` 吸附、`layout` 格子與彈入動畫、`mix` 預設、`lufs` 響度與限制器、`analysis` 波形與降噪、`schema` 專案格式、`history` 復原、`mime` 格式挑選、`latency` 校準運算 |
| `js/stage.js` | Canvas 合成器，預覽與匯出共用同一套版面公式 |
| `js/mixgraph.js`, `js/engine.js` | Web Audio 混音圖與播放引擎（預覽與離線匯出共用） |
| `js/recorder.js`, `js/latency.js`, `js/exporter.js` | 錄製、延遲校準、匯出 |
| `js/db.js`, `js/state.js`, `js/media.js` | IndexedDB、狀態與復原、媒體解碼與波形 |
| `js/ui/` | 時間軸（手勢）、底部面板 |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA |

專案格式沿用桌機版 Loopstation 的 v2 JSON（`tracks[].clips[]`、`enter`、`vol[]`、`slot` 等），媒體另存於 IndexedDB。

## 隱私

所有錄音、錄影與成品都只存在你的手機瀏覽器裡，不會上傳。
