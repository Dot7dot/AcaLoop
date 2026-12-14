# Loopstation spec (for the mobile web / PWA port)

Source: the Claude Code session "Loopstation 系統規劃" (2026-12-13 18:33 to 2026-12-14 06:47). In that session the desktop
Loopstation was planned and built inside the `MusicVideoKing` (`mvk`) repo. The how-to page "阿卡貝拉製作流程"
(`docs/acapella-workflow.html`) was also used.
Verbatim source that could be recovered is in `docs/reference-src/` (index in section 22).

Confidence marks used below:
- **[code]**: read directly from source code in the transcript.
- **[doc]**: from the design docs, API contract, or the agent prompts the lead wrote. This is what was specified; the
  agents reported building it, but the code itself was not visible.
- **[inferred]**: reconstructed from fragments. Check before relying on it.

---

## 0. What it is

A local editor for **one-person multi-voice a cappella music videos**. The creator records or imports one take per voice
part. Loopstation stacks the takes on a timeline, and the creator aligns, trims, splits and loops them, then balances
volume by percent. The export is a **1080×1920 9:16 grid video**: the lead starts full screen, then each voice's cell pops
in exactly when that voice starts singing.

On desktop it is a local web app:
- Server: Python stdlib, at `127.0.0.1:8765`.
- Client: vanilla ES modules, with no build step, no CDN and no npm.
- Compositor and mix engine: Python (PIL, numpy, ffmpeg), in `mvk/render.py`.
- The browser does recording, preview and editing. Media never leaves the machine (Rule 9).

The user's original request was a simple, low-text, icon-led editor that is obvious at a glance. It needed:
- Import videos.
- Simple cuts.
- Simple audio tweaks: volume and looping.
- Record audio or video directly.
- Timeline control.

---

## 1. End-to-end user workflow (from the how-to page, 8 stages)

1. **Plan on paper.**
   - List the voices. Up to 8 cells looks best.
   - Note when each voice enters. The cells pop in in that order.
   - Pick the BPM.
   - Use headphones and a portrait camera, with the face in the upper middle of the frame.
   - **The first voice recorded automatically becomes the big lead tile**, so record the lead first.
2. **Open the editor, create a project, calibrate latency once.**
   - To create a project: open the project-name menu, press ＋, type the title, press Enter.
   - Set the BPM in the sunken field, and turn on the metronome. The key latches and its LED lights green.
   - Snap is on by default.
   - Latency calibration: unplug the headphones, put the mic near the speaker, press the latency key. It plays 4
     clicks and shows the result in ms.
   - Calibrate again after changing the mic, the audio interface or the Bluetooth headphones.
3. **Record the lead.**
   - Press Home (the timecode shows 00:00.00), then press the rec dome (or R).
   - Two round keys appear: camera (video plus audio) and mic (audio only).
   - Count-in: 1 bar if a BPM is set, otherwise 3 s.
   - When recording video, the preview shows the live camera and the rec key breathes.
   - Press R again to stop. The file is converted and appears as track 1, and the preview shows the big lead.
   - Alternative: drag files onto the window, or press Import.
     - A drop on a track adds the file to that track.
     - A drop on empty space makes a new voice.
     - With several files, each file becomes its own voice.
4. **Stack the other voices.**
   - While recording, the existing mix plays in the headphones.
   - Click an empty part of the timeline to deselect, so the next recording becomes a **new** voice. If a track is
     selected, the recording goes into that track instead (useful for re-takes).
   - Put the playhead where the voice starts, then record.
   - Double-click a track name to rename it: EN on top (for example `BASS`), 中文 below (for example `低音`), then
     Enter. This label appears in the video pill.
   - To delete a track, click its trash twice within 3 s. Ctrl+Z undoes.
5. **Align and set the pop-in moments.**
   - Drag clips. They snap to the playhead, other clips' edges and beats. Hold Alt to stop snapping.
   - Zoom with Ctrl+wheel, `+`/`−`, or the fader. Scroll with Shift+wheel.
   - Drag the **diamond** at each track's top-left to the voice's first note. That moment is the voice's `enter`.
   - Press Space to listen.
   - For lyric-accurate alignment, ask Claude. This is a CLI feature, not in the UI.
6. **Cut and loop.**
   - Drag a clip edge to trim.
   - S splits the clip at the playhead; Delete removes the clip.
   - Drag the ⟲ handle at the bottom-right of a clip to the right to repeat it (bass lines, beatbox).
   - L toggles loop playback: the selected clip, otherwise the whole song.
7. **Balance by percent.**
   - Drag the thin horizontal line inside a clip up or down. It shows `+30%` / `−20%` while dragging.
   - Double-click the line to go back to 100%.
   - Mute key (M, blush LED); solo (headphones icon, sage LED).
   - Suggested order: bass first, then make the lead clearest, then tuck the harmonies in.
   - The preview audio is a quick-clean approximation. The export does the real mix (denoise, EQ, compression,
     room, −14 LUFS).
8. **Draft, check, then export.**
   - The lightning key makes a draft: 15 fps, about 30 s, file name ends `_draft`.
   - Check three moments: the first harmony entry, the middle of the song, and all voices in (the tile shows `8/8`).
   - Listen once on headphones and once on speakers.
   - The sage dome runs the final export: about 1 min for a 30 s, 8-track song. The progress ring fills and the key
     turns green. Output goes to `projects/<song>/renders/`.

Things the page says to **ask Claude** (CLI or agent, with no UI in v1):
- Change the lead or the layout (for example "make TOP the lead, use the equal grid").
- Verbal volume (for example "bass +50%, harmonies −30%").
- Apply a mix preset (five built in).
- Precise lyric-based alignment.
- Pull 3 still frames to check before delivery.

---

## 2. Architecture (desktop) and what it implies for the port

| Concern | Desktop single source of truth | Port note |
|---|---|---|
| Project format, defaults, v1 to v2 conversion, clip math, Rule 8 volume | `mvk/schema.py` [code] | Port to JS/TS. The JS mirror `time.js` already existed, with a 32-test parity suite `time.test.mjs`. |
| Grid geometry, pop-in animation, face crop | `mvk/layout.py` (not visible) mirrored by `web/js/scene.js` (not visible) | Derived from the v1 `render.py` [code]; see section 13. |
| Mix chain, presets, preview params | `mvk/mix.py` (not visible) | Section 14 (from v1 `render.py` [code] plus presets [code]). |
| Final compositor | `mvk/render.py` (new version not visible; v1 recovered) | The same formulas drive preview and export. That was a hard design rule: "never two layout formulas". |
| Tokens, voice palette, video theme, constants | `mvk/loopstation/defaults.json` [code, complete] | The server generates `/tokens.css` from `ui` (each key becomes `--key`). |
| Templates | `templates/project.json`, `templates/layouts/*.json`, `templates/mix/*.json` [code, complete] | Adding a layout or preset means adding a JSON file. |
| HTTP API contract | `mvk/loopstation/API.md` [doc] | Section 17. A PWA probably replaces this with IndexedDB/OPFS plus workers. |

Frontend module split (the web README):
- `main.js`: boot, tick, pollMedia, KEYS.
- `api.js`
- `store.js`: S, edit, begin/touch/end, flush, replace, load.
- `time.js`: mirror of schema.
- `scene.js`: mirror of layout.
- `stage.js`: canvas, video pool, drift, countdown, live camera.
- `audio.js`: WebAudio engine plus click.
- `metronome.js`
- `timeline.js`: drawing, zoom, geometry.
- `gestures.js`
- `trackhead.js`
- `actions.js`
- `topbar.js`
- `transport.js`
- `dropzone.js`
- `recorder.js`
- `latency.js`
- `ui.js`: icon, tooltip, toast, token reader.

Each file is under 300 lines.

---

## 3. Data model: project.json v2 [code: schema.py, templates/project.json]

The server-side folder layout:
```
projects/<name>/project.json
projects/<name>/media/
projects/<name>/cache/
projects/<name>/renders/
projects/<name>/work/
projects/.loopstation.json      # settings: {latency_ms, last}
```

Project names:
- The name is a slug of the title: forbidden characters stripped, whitespace turned into `_`, `untitled` if empty. A
  duplicate gets `_2`.
- Folders starting with `.` or `_` are hidden from the project list (`_` is for test projects). They can still be
  opened with `?p=<folder>`.

```jsonc
{
  "v": 2,
  "title": "", "artist": "",
  "media_dir": "media",
  "output": "",                                  // optional output name
  "canvas": {"w": 1080, "h": 1920, "fps": 30},
  "work_size": [720, 1280],                      // the frame every source is scaled/cropped to before compositing
  "theme": {                                     // video theme (export + preview), RGB arrays; defaults = defaults.json video_theme
    "bg": [20,21,26], "accent": [242,200,121], "tile_bg": [30,32,40],
    "text": [232,234,240], "muted": [138,144,160], "placeholder": [27,29,36]
  },                                             // v1 projects are filled with LEGACY_THEME instead (see 13.9)
  "layout": {"template": "grid_lead", "cols": 3, "rows": 4, "margin": 12, "radius": 30,
             "lead": [0,0,2,2] | null, "tile": [0,2] | null},
  "timing": {
    "r0": 0.0,                                   // ref time of video t=0. video t = ref - r0
    "anim": 0.38, "audio_lead": 0.12, "end_card": 1.9,
    "music_end": null,                           // optional override; default = max clip end of unmuted tracks
    "fade": [a, b]                               // optional; default [music_end-0.8, music_end+0.2]
  },
  "mix": {"preset": "acapella", "lufs": -14, "tp": -1.5, "denoise": -30, "room": "aecho=..."},
  "tempo": {"bpm": 0, "beats": 4, "anchor": 0.0}, // bpm 0 = off. Saved times are always seconds.
  "texts": {
    "counter_label": "VOICES 聲部",
    "opening_time": [0.2, 0.5, 1.3, 1.7],        // fade in 0.2-0.5, hold, fade out 1.3-1.7 (video seconds)
    "tile":    ["A CAPPELLA COVER", "<title>", "<artist>", "一人多聲部 · 阿卡貝拉"],
    "opening": ["<title>", "A CAPPELLA COVER · 阿卡貝拉翻唱"],
    "end":     ["謝謝收聽", "THANKS FOR LISTENING", "<title> - <artist> (cover)"]
  },
  "group_shift": {"<group>": 0.0},               // v1 legacy: per-group time shift
  "tracks": [ Track, ... ]
}
```

**Track**:
```jsonc
{
  "key": "v1",                 // unique; new tracks get v<N> (first free N >= count+1)
  "en": "VOICE 1", "zh": "",   // pill label (EN max 24 chars, ZH max 12 in the inline editor)
  "color": [127,181,255],      // auto from the voice palette by index
  "slot": "lead" | [r, c] | null,   // grid cell; auto-filled (see 13.2)
  "role": "bass",              // optional; mix presets can target it
  "group": "",                 // align/shift group (Rule 7.3)
  "enter": 3.52 | null,        // ref time the pop-in LANDS; audio opens at enter - audio_lead
  "clips": [ Clip, ... ],
  "gain_db": 0.0,
  "vol": [0.7, 1.5],           // Rule 8 multipliers (product = net linear gain on top of gain_db)
  "vol_history": ["-30%", "+50%"],
  "pan": 0.0,                  // -1..1
  "hp": 80,                    // high-pass Hz
  "eq": "equalizer=...",       // optional ffmpeg filter appended to the chain
  "mute": false,               // saved. Solo is NOT saved (preview-only).
  "face": [fx, fy, fh],        // optional, in work_size px; default [SW/2, SH*0.4, SH*0.3]
  "hdr": false,                // source needs tonemap
  "file": "...", "off": 0.0    // DERIVED in v2 (from the earliest clip) for the CLI analysis tools; do not edit
}
```

**Clip**: `{"id": "c1a2b3c4", "file": "rec_xxx.mp4", "in": 0.0, "out": 4.0, "at": 12.0, "loops": 1}`
- `id` is `"c"` plus 7 hex characters.
- `in` and `out` are seconds inside the file. `at` is the ref time where the clip starts. `loops` is at least 1.
- All times are rounded to 4 decimals.

Runtime (server-computed) keys start with `_`. They are stripped before saving (`strip_runtime`), both at top level and
per track:
- `_name`
- `_layout`: `{W, H, radius, margin, anim, lead_full, tile, tracks: {key: {rect, crop, crop_full, enter}}, order, lead}`.
  - `rect` is in canvas px; `crop` is in work_size px.
  - Only the lead has `crop_full`.
  - `order` is the track keys sorted by enter.
- `_mixview`: `{key: {gain: linear, pan, hp, mute}}`.
- `_media`: `{file: {dur, w, h, video, audio, ready, proxy, wav, peaks, error?}}`.
- `_music_end`

**v1 to v2 migration** (`normalize`):
- A track with `file`/`off` and no clips becomes one clip covering the **whole file**:
  `at = -(off + group_shift[group])`, `in = 0`, `out = duration`.
- If the clip started at `enter` instead, the 0.38 s before the pop-in would have no picture. That was a real bug.

**Defaults filled by `normalize`**:
- canvas, work_size, theme, layout from the template, timing (`r0` 0, anim, audio_lead, end_card), mix (lufs, tp,
  denoise −30), tempo.
- Each clip gets an `id` and `loops`.
- `_fill` assigns colors and slots.

**New project** (`new_project(title, artist, layout="grid_lead")`): the template is filled, then the texts above are
derived from the title and artist.

**Mix preset** (`apply_mix_preset`):
- `cfg.mix.update(preset.mix)`.
- For each track, apply `preset.tracks["*"]`, then `preset.tracks[track.role]`, then `preset.tracks[track.key]`.
- Set `mix.preset = name`.

---

## 4. Time model and formulas [code: schema.py]

- `ref` is the song clock. The UI ruler shows **video t = ref − timing.r0**, never negative: the ruler starts at 0 even
  though the view starts at −0.5.
- `span = max(0, out − in)`. `clip_len = span × loops`. `clip_end = at + clip_len`.
- `clip_own(c, ref) = in + fmod(ref − at, span)` when `at ≤ ref < clip_end`. Otherwise it is null (also when span ≤ 0).
- `active_clip(track, ref)`: iterate the clips **in reverse array order**; the first one sounding wins (later clips win on
  overlap).
  - In the export, overlapping clips on the same track get a 10 ms crossfade at the takeover [doc: engine report].
- `frame_source(track, ref, fps)`: picks which picture to show.
  1. The sounding clip.
  2. Otherwise hold the **last frame** (`max(in, out − 1/fps)`) of the clip that ended most recently.
  3. Otherwise the **first frame** (`in`) of the earliest clip.
- `split_clip(c, ref)`:
  - It does nothing unless `at < ref < clip_end`.
  - `k = floor((ref − at) / span)`, `own = clip_own(c, ref)`, `eps = 1e-3`.
  - The left side is built from:
    - The original clip with `loops = k` (only if k > 0).
    - Plus `new_clip(file, in, own, at + k·span)` if `own − in > eps`.
  - The right side is built from:
    - `new_clip(file, own, out, ref)` if `out − own > eps`.
    - Plus `new_clip(file, in, out, at + (k+1)·span, loops − k − 1)` if that count is > 0.
  - Cutting exactly on a loop seam must not create 0-length clips. This was a fixed bug.
- `track_enter(track, timing) = enter` if set. Otherwise `min(clip.at) + audio_lead` if there are clips, otherwise `r0`.
- `music_end(cfg) = timing.music_end` if set. Otherwise the max `clip_end` over **unmuted** tracks, otherwise `r0 + 1`.
- Total video length = `music_end − r0 + end_card` (1.9 s).
- `shift_track(tr, dt)` moves every clip's `at` **and** `enter`. `shift_group` shifts every track in the same group
  (Rule 7.3).
- **Volume (Rule 8)**:
  - "+X%" multiplies by (1 + X/100); "−X%" multiplies by (1 − X/100).
  - `apply_percent` appends `round(1 + pct/100, 4)` to `vol[]`, and appends `"+50%"` / `"-30%"` (with an optional note)
    to `vol_history`.
  - `vol_mult` is the product of `vol[]`.
  - `track_gain_db = gain_db + 20·log10(vol_mult)` (−120 if the product is 0).
  - `undo_percent` pops the last entry of both lists.
  - The UI only ever **sends a percent**; it never edits `vol` directly.
- Loop playback range (`actions.loopRange`) [code]:
  - With a clip selected: `[clip.at, clip_end]`.
  - Otherwise: `[min clip.at over all tracks (or r0), music_end]`.

---

## 5. Screen layout and visual design

### 5.1 Regions (desktop, designed for 1440×900, usable from 1100 px wide) [doc]

- **Top bar** (52 px):
  - Left: logo, then the project name (button that opens a dropdown).
  - Middle: Import, Rec.
  - Right: BPM field, metronome toggle, magnet (snap) toggle, latency key with an ms readout.
  - Far right: Draft (lightning) key and the Export dome.
- **Left**: the 9:16 preview canvas (360 px wide, scaled by devicePixelRatio). It is a sunken well when the project is
  empty.
- **Right**: the timeline.
  - Ruler on top.
  - One lane per track (56 px high), each with a track head (148 px wide) on its left.
  - The playhead is a thin line through all lanes.
- **Bottom transport** (56 px), in this order:
  - to-start
  - play/pause (big round key)
  - timecode LCD `mm:ss.cc`
  - loop
  - cut
  - undo, redo
  - zoom-out
  - zoom fader (range 0–1000, default 400)
  - zoom-in
- **Empty state** (no tracks): a big dashed sunken box in the lanes area with the drop icon and the one sentence
  「拖進影片」 (font-soft), plus a round mic dome next to it that starts recording.

### 5.2 Text rules (Rule 10) [doc]

- No text on buttons. Every control is an icon from `icons.svg`, plus an `aria-label`, plus a tooltip that appears
  after 0.4 s hover with "名稱 快捷鍵" (for example 「切 S」).
- Allowed text: numbers (timecode, %, BPM, latency ms, n/N), the project name, voice labels, and the single empty-state
  sentence.
- At most 2 steps per action. Main actions (play, record, import, export) stay in fixed positions. No modal dialogs.
  The only allowed mini-popover is the cam/mic source picker.
- Colors, spacing, radii, font sizes and motion come only from tokens (CSS vars). No hard-coded hex or px.
- No bouncy UI. The bounce animation exists only inside the video preview.

### 5.3 Palette and tokens (final white "physical device" theme) [code: defaults.json `ui`]

The user's five colors (coolors `edafb8-f7e1d7-dedbd2-b0c4b1-4a5759`) on pure white:

| token | value | token | value |
|---|---|---|---|
| blush | #EDAFB8 | bg | #FFFFFF |
| peach | #F7E1D7 | panel | #FCFBF9 |
| stone | #DEDBD2 | raised | #FFFFFF |
| sage | #B0C4B1 | sunken | #F4F2EE |
| slate | #4A5759 | line | #EEEBE5 |
| text | #4A5759 | line-strong | #DEDBD2 |
| text-dim | #7E8B8C | text-off | #B4BAB8 |
| accent / ok | #729475 (deep sage) | rec | #D9707E (deep blush) |

Depth tokens:
- `sh-raise`: `0 1px 0 rgba(255,255,255,.9) inset, 0 1px 2px rgba(74,87,89,.10), 0 4px 10px rgba(74,87,89,.08)`
- `sh-press`: `inset 2px 3px 6px rgba(74,87,89,.16), inset -1px -1px 2px rgba(255,255,255,.9)`
- `sh-inset`: `inset 2px 5px 10px rgba(74,87,89,.10)`
- `sh-float`: `0 12px 32px rgba(74,87,89,.14), 0 2px 6px rgba(74,87,89,.06)`

Device tokens:
- `key-hover` #F4F2ED; `led` 5px; `led-off` #E4E0D8.
- `glow-sage` / `glow-blush` (LED glow).
- `dome-blush`, `dome-rec`, `dome-sage`: radial gradients at 50% 28%. Full values are in defaults.json.
- `sh-dome`, `sh-slot`.
- `t-soft` 400ms; `ease-soft` ease-in-out.

Radii:
- `r-sm` 8px, `r-md` 14px, `r-lg` 25px (inputs, LCD, fader slots, pills), `r-pill` 999px.
- The how-to page also uses 18px cards.

Sizes:
- `lw` 1px; `icon` 20px; `icon-lw` 1.5.
- Spacing `s1`–`s5` = 4/8/12/16/24.
- Font sizes `fs-xs`/`sm`/`md`/`lg` = 11/13/16/24.

Fonts:
- `font-num`: 'Montserrat', 'GenSen'
- `font-ui`: 'GenSen', 'NotoTC'
- `font-soft`: 'Huninn', 'GenSen'
- The files (all SIL OFL, Rule 6): Montserrat-ExtraBold, GenSenRounded2TW-B (源泉圓體), jf-openhuninn-2.1 (粉圓),
  NotoSansTC-Bold.
- The how-to page uses Montserrat and Noto Sans TC from Google Fonts.

Motion:
- `t-fast` 120ms, `t-mid` 200ms, `t-pop` 320ms.
- `ease` cubic-bezier(.2,.8,.2,1).

Layout sizes: `track-h` 56px, `head-w` 148px, `preview-w` 360px, `topbar-h` 52px, `transport-h` 56px.

Voice palette (track colors, by index): `#7FB5FF #F2C879 #E58FA8 #8FD6B0 #B79CF0 #F0A070 #6FD0D8 #C9D67A`.

### 5.4 Physical-device behavior (style learned from Uiverse "Praashoo7/brave-moose-56", not copied) [doc]

- Keys are white and raised (`sh-raise`). On hover the face deepens to `key-hover` over 0.4 s ease-in-out. On press
  they move in (`sh-press`, translateY 1px). Disabled keys are flat and faint.
- **Latched toggles stay pressed in and light a corner LED.**
  - Sage glow: metronome, magnet, play while playing, loop, solo.
  - Blush glow: mute, and an armed trash.
  - Unlit LEDs are hidden on track-head keys, so 8 rows stay calm.
- Track-head keys lie flat until hovered or latched.
- Rec is a blush dome. While live it uses `dome-rec` and breathes (a box-shadow pulse).
- Export is a sage dome. Its progress ring sits in a recessed collar; the ring is full and green when done; it turns
  red on error, with the error in the tooltip.
- Play is a big round key. The timecode is a recessed LCD. Zoom is a fader slot with a ridged cap.
- Inputs (BPM, name edits) are sunken 25px pills with `sh-inset`; focus adds a sage ring.
- Menus, the source picker, tooltips and toasts are white and float on `sh-float`.
- A selected track head is a raised card with a bar in the track color on the left.
- The dropbox turns sage while dragging over it.
- While recording, the preview frame breathes in the rec color.
- `prefers-reduced-motion` stops the breathing and transitions.
- Zones are separated by soft shadows, not borders.

### 5.5 Icons (36 symbols in `web/icons.svg`, 24 grid, stroke 1.5, round caps, currentColor) [doc]

The SVG itself was **not recovered**. The ids, with their meaning:

| id | meaning |
|---|---|
| i-play | rounded triangle |
| i-pause | |
| i-stop | |
| i-to-start | bar and left triangle |
| i-loop | two rounded arrows forming a ring |
| i-cut | scissors |
| i-rec | ring and solid dot |
| i-mic | |
| i-cam | |
| i-import | down arrow into a tray |
| i-export | up arrow out of a tray |
| i-plus | |
| i-trash | |
| i-undo, i-redo | |
| i-volume | speaker and 2 waves |
| i-mute | speaker with a slash |
| i-solo | headphones |
| i-metronome | |
| i-zoom-in, i-zoom-out | |
| i-check | |
| i-folder | project |
| i-draft | lightning |
| i-film | final export |
| i-grid-lead, i-grid | layout pictograms |
| i-magnet | snap |
| i-chevron-down | |
| i-close | |
| i-download | |
| i-latency | stopwatch |
| i-eye | |
| i-drop | dashed box with a down arrow |
| i-wave | |
| i-logo | loop ring with a dot |

Mix-preset icon names used in the templates: wave, mic, bass, dry, hall.

The preview canvas keeps the **dark video theme** (matching the export), not the UI colors. Only the empty project
shows the light sunken well.

---

## 6. Feature list with exact behavior, desktop gesture, and suggested touch equivalent

Hit-testing constants [code: gestures.js]:
- `EDGE = 6` px: trim zone, and the enter-diamond hit box ±6 px.
- `SNAP = 8` px: snap tolerance.
- The volume line hit band is ±3 px.
- The loop-handle zone is the bottom-right square of size `s3 × 1.4` = 16.8 px. It only exists when the clip is wider
  than `s5 × 1.5` = 36 px.
- The left-trim zone only exists when the clip is wider than 12 px.
- Hit priority:
  1. The enter diamond.
  2. Clips, iterated **last-to-first**. Within a clip: trimL, trimR, loop, vol, body.
  3. Otherwise the lane, otherwise none.

Touch (suggested for the PWA):
- Enlarge hit zones to at least 24 to 44 pt; touch needs fatter targets.
- Use explicit handles on the **selected** clip instead of hover zones.
- Long-press acts as "Alt" (snap off).

| # | Feature | Exact desktop behavior | Suggested touch equivalent |
|---|---|---|---|
| 1 | Project menu | Click the project name: dropdown of projects (newest first: icon, title, track count) plus a ＋ item. ＋ turns into an inline input (max 60): Enter creates and opens; Esc closes. Projects hidden if the folder starts with `.` or `_`. Boot order: `?p=` (if it opens), else the last project, else the newest. | Tap the name to open a bottom sheet; ＋ shows the inline input with the soft keyboard. |
| 2 | Auto project | Import or record with no project open creates one titled with today's date (numbers only) [code: ensureProject]. | Same. |
| 3 | Import | Import key opens a file picker; also drag-drop anywhere on the window (the lanes show a thin accent outline). The drop target comes from the pointer: over a lane means that track; below the lanes means `new`. The drop time `refOf(x)` becomes `clip.at`. Several files: the first goes to the target, each other file becomes a new voice at the same time. Upload is sequential. New clip covers the whole file. | Import key opens a file picker (`accept="video/*,audio/*"`, multiple). Drop target = the selected track, otherwise new; at = playhead. Also support the Share Target API. |
| 4 | Record | See section 9. Rec (or R) opens a mini-popover with cam and mic domes, then count-in, then recording. Rec or R again stops. Target is the selected track, otherwise a new track. | Big rec dome; source picker as two domes; stop by tapping again. |
| 5 | BPM | Numeric sunken field in the top bar; `tempo.bpm` (0 = off). Beats per bar = `tempo.beats` (default 4). Shows beat/bar lines and enables beat snap. | Numeric keypad field; optional tap-tempo (not in desktop). |
| 6 | Metronome | Toggle (LED). Clicks on the beat grid during play and record, **headphones only**, never in an export (Rule 7). | Same. Warn if no headphones (cannot detect reliably; just remind). |
| 7 | Snap (magnet) | Toggle, default on. Rules in section 7. | Same toggle; long-press drag = no snap. |
| 8 | Latency | Key with the ms readout (hidden when empty). Click runs calibration (section 10); the key pulses while busy. If not calibrated, the first record shows a hint toast. | Same; mobile round-trip is often 50 to 200 ms, so calibration matters more. |
| 9 | Draft export | Lightning key: `POST export {draft:true}`, 15 fps, ultrafast, output `<name>_draft.mp4`. | Same key. |
| 10 | Export | Sage dome: final export; progress ring polled every 500 ms; when done the icon becomes download, and clicking opens the render in a new tab. Error: red with the tooltip message. | Same; use the share sheet or a download. |
| 11 | Preview | 9:16 canvas mirroring the export layout and animation (section 13), using proxies. Shows the live mirrored camera while recording, and the count-in digits. | Top half of a portrait phone; tap to play/pause; optional full screen. |
| 12 | Ruler scrub | pointerdown on the ruler pauses if playing, seeks to `refOf(max(0, x))`, follows the drag, and resumes on release if it was playing. | Drag on the ruler. |
| 13 | Lane click | Click on empty lane or below the lanes: select that track (or none), clear the clip selection, seek the playhead to that x. Ignored while recording. | Tap. |
| 14 | Select clip | Click on a clip selects its track and the clip (outline turns accent). | Tap. |
| 15 | Move / change track | Drag the body (cursor grab, then grabbing). Moves `at` with snap (both edges of the clip are snap candidates). Moving vertically into another lane moves the clip to that track (`S.sel.track = dest.key`). | Long-press then drag (so plain drags scroll the timeline), or drag the selected clip's body. |
| 16 | Trim | Pointer within 6 px of the left or right edge (ew-resize). Changes `in` (with `at`, so the content stays in place) or `out`. Clamped to 0..file duration and length ≥ `min_clip` 0.05 s; snapped. **Known quirk**: on a looped clip, dragging the right edge changes each loop's length (out), not the total. | Two pill handles on the selected clip's edges. |
| 17 | Loop handle ⟲ | Bottom-right handle: drag right or left changes `loops` in steps of one span (out − in), minimum 1. Loop seams are drawn as dashed lines. | A ⟲ handle on the selected clip; also +/- steppers. |
| 18 | Volume line | Semi-transparent horizontal line inside every clip of the track. Its height comes from the net multiplier (`_mixview.gain`). Drag vertically (ns-resize); a tooltip shows `fmtPct(new/base)`, for example `+30%`. On release: `pct = round((new/old − 1)·100)`; if not 0, `POST percent` (the server multiplies `vol[]` and appends history), and the response replaces state. The track head shows the current %. | Vertical drag on the selected clip's line (larger hit band), or a % stepper in the track sheet. |
| 19 | Reset volume | Double-click the line sends `pct = pctBetween(netGain, 1)` (back to a net 100%), if not 0. | Double-tap the line. |
| 20 | Enter diamond | Small diamond at `x = trackEnter(tr)`, `y = lane top + s1`. Drag horizontally: `tr.enter = r4(e0 + dt)`, snapped to the same targets; Alt disables snap. Sets when the cell pops in; audio opens 0.12 s earlier. | Bigger diamond handle; drag. |
| 21 | Split | S key or the cut key: at the **audio playhead** `audio.now()`. With a clip selected, splits that clip; with only a track selected, splits **every clip of that track** that contains the playhead. Uses `splitClip`. | Scissors button in the transport. |
| 22 | Delete clip | Delete or Backspace removes the selected clip; the track stays selected. | Trash in the clip action bar. |
| 23 | Rename voice | Double-click the label: two inline inputs, EN (max 24) and 中文 (max 12). Enter or blur commits (an empty EN keeps the old value); Esc cancels. Tooltip shows "EN 中文". | Tap the label to edit. |
| 24 | Mute | Key in the track head (icon volume or mute, blush LED), or M for the selected track. Saved to the project (`track.mute`); undoable. | Same. |
| 25 | Solo | Headphones key (sage LED). Preview-only set `S.solo`; not saved. With any solo active, only soloed tracks are scheduled. | Same. |
| 26 | Delete track | Trash: the first click arms it (blush LED) for 3 s; a second click within 3 s deletes; it disarms after 3 s. | Same, or swipe-to-delete with an undo toast. |
| 27 | Transport | to-start (Home), play/pause (Space), timecode, loop (L), cut (S), undo, redo, zoom-out, fader, zoom-in. | Bottom bar; the fader becomes pinch. |
| 28 | Frame step | ←/→ one frame (1/30 s); Shift+←/→ 1 s. | Optional jog wheel or ±frame buttons. |
| 29 | Zoom | Ctrl/Cmd+wheel: `pps ×= exp(−deltaY·0.002)`, anchored at the pointer x. `+`/`=` and `−`/`_` keys and the transport buttons; fader 0–1000 (default 400). | Pinch on the timeline, anchored at the pinch center. |
| 30 | Scroll | Shift+wheel or a horizontal wheel: `t0 += (deltaX or deltaY)/pps`. Auto-scroll keeps the playhead in view (`x > w − m` or `x < 0` sets `t0 = ref − r0 − m/pps`). | One-finger pan on empty timeline; follow the playhead. |
| 31 | Undo / redo | Ctrl+Z; Ctrl+Shift+Z or Ctrl+Y; transport keys. | Buttons; optional two-finger tap. |
| 32 | Tooltips | 0.4 s hover: "名稱 快捷鍵". | Long-press shows the tooltip. |
| 33 | Toasts | Icon-only small toasts: errors show the icon of the failed action plus the message; there is a busy toast during uploads. | Same. |
| 34 | Media polling | While any `_media[file].ready` is false, poll `GET media` every 1.5 s. The cell draws a placeholder; the clip shows thin loading stripes. | Same, with a worker transcode queue. |
| 35 | Lead / layout / mix preset | **No UI.** The first track becomes the lead (`_fill`). Layout and preset are changed via Claude/CLI (`apply_mix_preset`, layout template). | Needs UI in the PWA: "make lead" in the track sheet, a layout picker (grid_lead/grid icons), a preset picker (5 icons). Rule 8.1: ask which take is the lead, never guess. |

Keyboard map [code: main.js KEYS, plus the doc]:

| Key | Action |
|---|---|
| Space | togglePlay |
| s | cut |
| Delete / Backspace | delete clip |
| Home | to start |
| l | toggle loop |
| r | record toggle |
| m | mute the selected track |
| + / = | zoom in |
| - / _ | zoom out |
| ←/→ | ±1 frame |
| Shift+←/→ | ±1 s |
| Ctrl+Z | undo |
| Ctrl+Shift+Z / Ctrl+Y | redo |

Key names are lowercase. Shortcuts are ignored inside inputs.

---

## 7. Timeline drawing, snap, zoom

View state [code: timeline.js]:
- `V = {pps: 60, t0: −0.5, w, snapAt, drop, volDrag, volTip}`.
- `xOf(ref) = (ref − r0 − t0)·pps`; `refOf(x) = x/pps + t0 + r0`.
- Reset view: `t0 = −0.5`.

Ruler [code]:
- Tick step is the first of `[0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]` with `step·pps ≥ 2.5·s5` (60 px),
  otherwise 600.
- Labels show `t.toFixed(1)` when step < 1, otherwise an integer, at x+3. Ticks start at `max(0, …)`, so there are no
  negative labels.
- Ticks are `line-strong`, lower 55%.
- When BPM > 0, beat lines are drawn from `beatGrid(tempo, …)`:
  - Bars: `text-dim`, from 60% height.
  - Beats: `line-strong`, from 80% height.
  - The beat grid uses `tempo.anchor` as beat 0, at 60/bpm spacing, with a bar every `beats` beats [inferred].

Clips [code/doc]:
- Rounded rect, track color fill at alpha 0.26 on white (0.20 in the dark version).
- Border: accent if selected, otherwise the track color at 0.9.
- Waveform: peaks from `in..out`, repeated `loops` times, track color at about 0.85.
- Loop seams: dashed lines.
- Volume line: horizontal, at `volY(netGain)` (mapping not recovered).
- While dragging: a vertical guide at `V.snapAt`, and the volume tooltip on a `sunken` fill.

Snap [code]:
- Snap applies only when `S.snap` is on and Alt is not held.
- Tolerance = `8 / pps` seconds.
- Targets: the playhead, `timing.r0`, every other clip's `at` and `clip_end`, and beat times in the visible range ±200 px
  (max 3000 beats).
- For each edge of the dragged thing (move: start and end; trim: that edge; enter: enter) against each target, pick the
  smallest |d| within tolerance. Apply that shift and set `V.snapAt` to draw a guide.
- The "0" target in the spec is covered by r0 (video t = 0).

Zoom: there is no hard pps clamp in the recovered code; the fader maps 0–1000 to pps (mapping not recovered).
Suggested clamp: 5 to 800 px/s.

---

## 8. State, undo and save model [code fragments + doc]

- The frontend holds the whole project `S.p`, plus `S.name`, `S.sel {track, clip}`, `S.solo` (Set), `S.loop`,
  `S.snap`, `S.metro`, `S.latency`, `S.rec`, `S.playhead`.
- `edit(fn)` pushes an undo snapshot of the project, mutates it, and schedules a debounced `PUT` after 600 ms.
  - Drags use `begin()` (snapshot once), `touch()` (each move, no snapshot), and `end()` (schedule save). So one drag is
    one undo step.
  - The volume drag does not call `end()`; it goes through percent instead.
- A **PUT response merges only the `_` keys** into `S.p`, so it never clobbers edits made in the meantime.
- `import`, `record` and `percent` responses are full new states: `flush()` the pending PUT first, then `replace()` the
  whole state and push an undo snapshot.
- Known lag: after undoing a volume change, the playback `_mixview.gain` updates only when the next PUT returns
  (about 0.6 s).
- The PWA port should compute `_mixview` and `_layout` locally (they are pure functions) to remove this lag.
- Solo, loop and selection are not saved. Mute is saved. Settings (`latency_ms`, `last`) are global, not per project.

---

## 9. Recording logic [code: recorder.js lines 55–124; doc]

1. `start(kind)`, where kind is `av` or `a`.
   - It returns if already recording, and calls `ensureProject()`.
   - If `S.latency` is falsy (0 means "never calibrated"), it shows the hint toast `i-latency` for 4 s.
2. getUserMedia:
   - Audio: `{echoCancellation:false, noiseSuppression:false, autoGainControl:false, channelCount:1}`.
   - Video: `{width:720, height:1280, frameRate:30}`, falling back to the browser default.
   - On failure: an error toast with the cam or mic icon.
3. Pause playback and create the AudioContext.
4. Target: `key = S.sel.track` if it exists, otherwise null (meaning new).
   - `ref = S.playhead`.
   - `S.rec = {phase:'count', track:key, lane, at:ref, kind}`.
   - Show the live camera in the preview (mirrored with `translate(W,0) scale(−1,1)`, cover-fit).
   - Add the `recording` class to body (red breathing frame).
5. **Count-in**:
   - If `bpm > 0`: `n = max(1, tempo.beats || 4)` beats at `dt = 60/bpm`, and the metronome schedules count-in clicks
     from `t0 = ac.currentTime + 0.05`.
   - Otherwise: `n = 3`, `dt = 1 s`, with no clicks.
   - Large digits `n … 1` are drawn over the preview, one per dt, awaited on the AudioContext clock.
   - It can be cancelled.
6. MediaRecorder:
   - Video mime candidates: `video/webm;codecs=vp9,opus`, then vp8,opus, then plain `video/webm`.
   - Audio mime candidates: `audio/webm;codecs=opus`, then `audio/webm`.
   - `mr.start(1000)` (1 s chunks); the code awaits `onstart`, then `wRec = performance.now()`.
7. **Monitoring**: `metronome.reset()`, then `delay = audio.play(ref)`; the existing mix plays from the same ref.
   - `wPlay = performance.now() + delay·1000`.
   - **`S.rec.at = ref − (wPlay − wRec)/1000`**: this is the ref time of the recorded file's t = 0.
   - Phase becomes `rec`. The doc spec says a growing red clip is drawn on the target lane.
8. `stop()`:
   - Phase becomes `upload`. Stop the MediaRecorder, pause audio, release the stream.
   - Build the blob and show a busy toast.
   - `flush()`, then `POST record?track=<key|new>&at=<rec.at>&latency=<S.latency||0>&kind`.
   - Then `replace(state)`.
9. Server:
   - Writes the upload in 1 MB chunks.
   - Converts webm to CFR 30 mp4 (libx264 crf 18, AAC 192k) for av, or to 48 kHz wav for a.
   - Every recording is a **new file** (take); nothing is overwritten.
   - `clip.at = at − latency/1000`; the new clip covers the whole file.
   - On a new track, the slot and color come from `_fill`.
10. Placement rule: the clip lands at the playhead at record start, corrected for MediaRecorder start skew and the
    calibrated latency.
11. Untested in the real browser: the actual mic/cam record and calibration were never exercised end to end. Only the
    server conversion was tested, with synthetic files.

Deferred:
- Punch-in.
- Multi-take switching per track. The musician role asked for it; it was deferred.
- Live waveform while recording.

---

## 10. Latency calibration [code header + doc]

- Unplug the headphones and put the mic near the speaker.
- Send 4 clicks (Oscillator) out of the speaker while capturing the mic through an **AudioWorklet tap**. The worklet is
  created from a Blob URL and posts each input quantum with its exact `currentFrame`, on the same clock as the
  AudioContext.
- Detect each click onset with an energy threshold. Average the round-trip = latency_ms.
- Save with `POST settings {latency_ms}` and show it next to the key.
- If over 150 ms (likely Bluetooth), show a warning toast (icon plus number).
- Stored globally in `projects/.loopstation.json`.

---

## 11. Metronome [code fragments]

- A look-ahead scheduler `pump()` runs every tick while playing or recording, when `S.metro` is on and BPM > 0.
  - It schedules beats from `beatGrid(tempo, max(ref, lastT+1e−4), ref+0.15, 16)`, so the look-ahead is 150 ms.
  - On a backward seek (`ref < lastT − 0.5`) it resets `lastT`.
- Click: an OscillatorNode into the destination (monitor only). Bar accents are likely [inferred].
- `countIn(t0, n, dt)` schedules the count-in clicks.
- **Never rendered into any file or export.**

---

## 12. Preview engine [doc + code fragments]

**Audio** (master clock: a single AudioContext):
- For each unmuted clip (only soloed tracks if any solo is on), on play: an `AudioBufferSourceNode` with
  buffer = the decoded proxy wav, `loop=true`, `loopStart=in`, `loopEnd=out`. It starts at the right phase and stops at
  clip end.
- Chain:
  1. Per-clip Gain with 10 ms fades.
  2. Track highpass Biquad (`_mixview.hp`).
  3. Track Gain (`_mixview.gain`, linear).
  4. StereoPanner (pan).
  5. Master Gain.
  6. DynamicsCompressor limiter (threshold −1, ratio 20).
  7. Destination.
- Audio is silent before `enter − audio_lead`, the same as the export.
- Edits during playback reschedule on the next requestAnimationFrame.

**Video**:
- One hidden, muted, `playsInline`, `preload=auto` `<video src=proxy>` per file (a second one if two clips of the same
  file show at once).
- Each frame computes the frame_source own time. Drift over 40 ms sets playbackRate to 0.97 or 1.03; over 150 ms it sets
  currentTime. While paused or scrubbing it sets currentTime directly.
- The crop in proxy coordinates = `crop × proxyW / work_size[0]`.

**Preview audio quality differs from the export**:
- Preview: proxy wav = generic chain `highpass 80 → afftdn −30 → compressor`, RMS normalized to −20 dBFS, 48 kHz mono
  s16. Then WebAudio hp, gain and pan, and the limiter.
- No per-preset EQ, no room/aecho, no loudnorm, no head-fade smoothstep (only 10 ms clip fades), no song fade-out.
- `_mixview` values come from the backend (`mix.preview_params`) and are not recomputed in JS.

**Preview canvas vs export** [code: stage.js]:
- Same layout and animation (`scene.js` mirrors `layout.state`).
- The pill text is drawn in theme bg instead of (28,14,20).
- The tile draws only: the title (46k at y = 104k), `live/total` (80k at y = 300k), and the dots
  (y = 412k; entered dots in the track color, the rest muted at 0.35).
- **Not in the preview**: glow ring, opening title, end card, tile lines 0/2/3, "VOICES 聲部".
- Audio-only voice: a cell tinted with the track color at 0.16, plus a mic line drawing in the track color at 0.75,
  line width `5k` (k = min(w,h)/300):
  - capsule `rr(cx−22k, cy−60k, 44k, 80k, 22k)`
  - arc r 40k at cy−5k from 0.15π to 0.85π
  - stem from cy+35k to cy+60k
  - base ±22k
- A placeholder is drawn when a track has no ready proxy (`placeholder(rect, alpha, r=0)`).

---

## 13. The 9:16 video layout algorithm (export = preview) [code: v1 render.py; the new layout.py is equivalent per the engine report: 919-frame comparison, mean diff about 0.5 gray levels]

### 13.1 Grid geometry

- `W, H = 1080, 1920`; `M = margin = 12`; `R = radius = 30`.
- `CW = (W − (cols+1)·M) / cols`; `CH = (H − (rows+1)·M) / rows`.
  - grid_lead (3×4): CW = 344, CH = 465.
  - grid (2×4): CW = 522, CH = 465.
- `cell(r, c, rs=1, cs=1) = (M + c·(CW+M), M + r·(CH+M), cs·CW + (cs−1)·M, rs·CH + (rs−1)·M)` as (x, y, w, h), floats.
- Templates:
  - `grid_lead`: cols 3, rows 4, lead `[0,0,2,2]`, so LEAD_RECT = cell(0,0,2,2) = (12, 12, 700, 942). Tile at `[0,2]`
    = (724, 12, 344, 465), so the tile scale k = 465/460. This leaves **7 voice cells**: (1,2), (2,0), (2,1), (2,2), (3,0), (3,1), (3,2).
  - `grid`: cols 2, rows 4, no lead, no tile: **8 cells**.

### 13.2 Slot assignment (`_fill`)

- Free cells = `grid_cells(layout)`: row-major, excluding the lead block and the tile.
- Already-taken `[r,c]` slots are removed from the free list.
- In track order:
  - Color = `voices[i % 8]` if missing.
  - `en = KEY.upper()` if missing; `zh = ""`.
  - If the slot is missing: the **first track without a slot becomes `"lead"`** when the layout has a lead and none
    exists yet. Otherwise it gets the next free cell, or null if the grid is full (the voice is not shown).
  - A `"lead"` slot in a layout without a lead becomes a free cell.
- Example (Neu Roses): bass [3,1], bari [3,2], harm [2,1], tenor [3,0], lowh [2,2], top [2,0], hhar [1,2].

### 13.3 Animation state (`state(sp, ref)`)

- `ease_io(u) = u < 0.5 ? 4u³ : 1 − (−2u+2)³/2`.
- `ease_back(u, s=1.8) = 1 + (s+1)(u−1)³ + s(u−1)²`.
- ANIM = `timing.anim` = 0.38 s.
- **Lead shrink**:
  - `first = enter(2nd voice) − ANIM`. In v1 the 2nd voice is the second track in track order. The new engine orders
    voices by `track_enter` (`_layout.order`).
  - With only one voice, `first = music_end − ANIM`.
  - `e0 = ease_io(clamp((ref − first)/ANIM, 0, 1))`.
  - Lead rect = `lerp((0,0,W,H), LEAD_RECT, e0)`, alpha 1.
  - Grid alpha `ga = e0`; corner radius = `R·e0`, so the lead is square while full screen.
- **Each other voice**:
  - `st = enter − ANIM`. Not drawn while `ref < st`.
  - `u = min(1, (ref − st)/ANIM)`; `s = 0.5 + 0.5·ease_back(u)` (overshoots slightly above 1).
  - Rect = target cell scaled by s around its center: `(x + w(1−s)/2, y + h(1−s)/2, w·s, h·s)`.
  - Alpha = `min(1, 2.5u)`. **The pop-in lands exactly at `enter`** (Rule 7.2: on the voice's first sung note).
- `live` = the set of panels with alpha ≥ 1. The lead counts, so the tile count starts at 1.
- In the `grid` template there is no lead phase: all voices pop into cells, and ga is effectively 1 [inferred].

### 13.4 Per-frame compose order (`compose`)

1. Fill the canvas with `theme.bg`.
2. If `ga > 0`:
   - Paste the title tile for `count = len(live)` at alpha ga.
   - For every non-lead voice not in `live` (not yet entered, or still popping), paste a **placeholder** at its target
     cell at alpha ga.
3. For each panel (lead first, then voices in order):
   - Frame = `frame_source(track, ref)` from the work-size frame (720×1280).
   - Resize into the rounded rect (int-rounded, at least 2 px) using **crop_box** (13.5).
   - If `ga > 0.5`: draw the **glow ring**.
     - A 5 px rounded outline in the track color.
     - Alpha = `(0.25 + 0.75·env[i][frame])·ga`.
     - `env` = per-frame (1/fps hop) RMS of the track's mixed audio, divided by its 95th percentile (of values > 1e−4),
       clipped to 0..1.
   - Paste with the rounded mask (radius `R·e0`, supersampled ×3), times alpha.
   - **Voice pill** at `(x+18, y+18)` with alpha `pa`:
     - Voices: `pa = min(1, (alpha−0.6)/0.4)`. Lead: `pa = ga`.
     - Only while `ref < music_end − 0.3`.
4. **End card**:
   - `a_end = fade(ref, music_end − 0.3, music_end + 0.5, …)`: ramps 0 to 1 over 0.8 s, then holds.
   - Blend the frame toward bg by `0.75·a_end`.
   - Paste the end block (440 px tall) at `y = H/2 − 230` with alpha a_end.
5. **Opening title** (only when `texts.opening` exists; the grid template omits it per Rule 1):
   - `a_t = fade(t, 0.2, 0.5, 1.3, 1.7)` (trapezoid, video seconds).
   - Block 280 px tall pasted at y = 30.

`fade(t,a,b,c,d)`: 0 outside [a,d]; linear up over a→b; 1 over b→c; linear down over c→d.

### 13.5 Face crop (`crop_box(tr, w, h)`)

- Work size `SW×SH = 720×1280`.
- `face = tr.face` or `[SW/2, SH·0.4, SH·0.3]`. Faces are measured with the CLI `mvk faces`.
- `a = w/h` (target rect aspect).
- `ch = min(SH, SW/a, max(fh·2.2, h·0.67))`; `cw = ch·a`.
- `cx = clamp(fx, cw/2, SW − cw/2)`; `cy = clamp(fy + 0.10·ch, ch/2, SH − ch/2)`.
- Box = `(max(0, cx−cw/2), max(0, cy−ch/2), min(SW, cx+cw/2), min(SH, cy+ch/2))`, clamped to fix float overshoot.
- Sources are first normalized to work size: `fps=30, scale=720:1280:force_original_aspect_ratio=increase,
  crop=720:1280`, with an HDR tonemap prefix if `hdr`, and the rotation baked in.
- `_layout` gives the lead both `crop` (at the lead rect) and `crop_full` (full screen). During the shrink, the crop is
  recomputed per frame from the animated rect (the v1 code calls crop_box with the current w, h).

### 13.6 Voice pill

- Font size starts at 24 and decreases by 1 until the width ≤ `maxw = CW − 40` or the size reaches 16.
- EN in Montserrat ExtraBold; ZH in GenSen Bold.
- `pad = 16`, `gap = 9`.
- `w = 2·pad + w_en + (gap + w_zh if zh)`; `h = int(size·1.75)`.
- Rounded rect with radius h/2, fill = track color at alpha 238/255.
- Text color (28,14,20) in the export (the preview uses theme bg).
- EN at (pad, h/2), left-middle anchor; ZH at (pad + w_en + gap, h/2 + 1).

### 13.7 Title tile (designed for a 460 px cell; k = h/460)

- Rounded rect with radius R, fill `tile_bg`, outline accent at alpha 150, width 2.
- All lines are centered at cx with a middle anchor:

| Line | Font | y | Color |
|---|---|---|---|
| `tile[0]` "A CAPPELLA COVER" | Montserrat 20k | 46k | accent |
| `tile[1]` title | Montserrat 46k, shrunk by 2 while wider than w − 30 (min 20) | 104k | text |
| `tile[2]` artist | Montserrat 22k | 148k | muted |
| accent rule from cx−50 to cx+50 | width 3 | 180k | accent |
| `tile[3]` "一人多聲部 · 阿卡貝拉" | GenSen 24k | 218k | text |
| "{count}/{N}" | Montserrat 80k | 300k | accent |
| `counter_label` "VOICES 聲部" | GenSen 22k | 366k | muted |

- Dots: `N` dots at y = 412k.
  - `step = min(32, (w−40)/N)`; `r = min(9, 0.3·step)`.
  - `x_j = cx + (j − (N−1)/2)·step`.
  - Fill: the track color if `j < count`, otherwise (80,50,62) in the export, or muted at 0.35 in the preview.

### 13.8 Placeholder, opening, end blocks

- **Placeholder**: rounded rect with radius R, fill `theme.placeholder`, outline (90,60,72) width 2. Circle r 30
  outline (110,75,88) width 3, and a ±13 px cross, width 4.
  - The preview uses `muted` at 0.25 for the outline and at 0.6 for the circle and cross.
- **Opening block** (W×280):
  - `opening[0]` in Montserrat 92, text color, at y = 110.
  - `opening[1]` in GenSen 40, accent, at y = 200.
- **End block** (W×440):
  - `end[0]` in GenSen 110, white, at y = 150.
  - `end[1]` in Montserrat 48, accent, at y = 268.
  - `end[2]` in Montserrat 32, muted, at y = 340.
- Text blocks have a stroke of `max(3, size//14)` in (16,8,12).

### 13.9 Themes

- New default `video_theme`: bg (20,21,26), accent (242,200,121), tile_bg (30,32,40), text (232,234,240),
  muted (138,144,160), placeholder (27,29,36).
- `LEGACY_THEME` (used for v1 projects so old renders stay identical): bg (22,12,17), accent (255,92,138),
  tile_bg (40,20,30), text (255,240,244), muted (230,190,205), placeholder (34,20,27).

---

## 14. Audio chain and mix presets [code: v1 render.py + templates/mix; doc for v2 changes]

**Per-track clean chain** (ffmpeg, mono, 48 kHz):
```
highpass=f={track.hp (80)},afftdn=nf={mix.denoise (-30)},acompressor=threshold=-22dB:ratio=2.5:attack=10:release=160:makeup=1.5[,{track.eq}]
```
- Then **voiced-RMS normalization**:
  - Split into 480-sample blocks (10 ms) and compute the RMS of each block.
  - Keep the blocks above the 60th percentile.
  - Scale so their RMS is −20 dBFS.
- Then multiply by `10^(track_gain_db/20)` (gain_db plus the Rule 8 multipliers).

**Bus** (v2 clip-aware):
- Each clip is placed at its `at`, reading `own` per sample.
- Clip edges get a 10 ms fade (`edge_fade`). Loop seams get a 20 ms equal-power crossfade (`loop_xfade`). Overlapping
  clips get a 10 ms crossfade, and the later clip wins.
- **Head gate**:
  - `g = clip((t − (enter − 0.12)) / 0.08, 0, 1)`, then smoothstep `g²(3 − 2g)`.
  - The voice is silent before its pop-in lead.
- **Song fade-out**: `fo = clip((F1 − t)/(F1 − F0), 0, 1)`, then `0.5 − 0.5·cos(π·fo)`, with
  `[F0, F1] = [music_end − 0.8, music_end + 0.2]`.
- Mute sets g to 0.
- **Constant-power pan**: `θ = (pan+1)·π/4`; `L = cos θ·√2`, `R = sin θ·√2`.
- The mix length is `(music_end − r0 + end_card)` seconds.

**Master**:
- `[room,]loudnorm=I={lufs}:TP={tp}:LRA=11`, run in **2 passes**:
  1. Measure (print_format json).
  2. `linear=true` with the measured_I/TP/LRA/thresh and offset.
- 48 kHz stereo wav. The cache name is `mix.wav` (or `mix_draft.wav` for drafts).
- Measured on a real song: −14.0 LUFS, −1.5 dBTP.

| Preset (icon) | mix | per-track |
|---|---|---|
| `acapella` (wave), the default "clean a cappella" | lufs −14, tp −1.5, denoise −30, room `aecho=0.85:0.8:41\|73\|109\|151:0.22\|0.15\|0.10\|0.06` | `*`: hp 80 |
| `lead_forward` (mic) | same as acapella | `*`: hp 80; `lead`: hp 90 + `equalizer=f=3000:t=q:w=1:g=2`. Its `_doc` says "harmonies −16%", but the JSON has no vol change. |
| `bass_heavy` (bass) | same as acapella | `*`: hp 100; `bass`: hp 40 + `bass=g=4:f=110` |
| `dry_close` (dry) | denoise −25, room "" (none) | `*`: hp 80 |
| `hall` (hall) | lufs −15, room `aecho=0.8:0.85:60\|120\|200\|300:0.3\|0.2\|0.12\|0.07` | `*`: hp 80 |

Preset selectors are `*`, then `track.role`, then `track.key`. So the `lead` and `bass` entries only apply to a track
whose role or key is literally `lead` or `bass`. New tracks are keyed `v1, v2, …`, so set `role`.

**Preview vs final summary**:

| | Preview | Final |
|---|---|---|
| Denoise/compression | baked into the proxy wav (generic hp80) | per-track hp/eq per preset |
| Level normalization | RMS −20 dBFS, in the proxy | same, then 2-pass loudnorm to −14 LUFS |
| Room reverb | none | aecho per preset |
| Fades | 10 ms per clip; gated before enter − 0.12 | smoothstep 80 ms head, edge/seam crossfades, cosine song fade-out |
| Limiter | WebAudio compressor, −1 dB, 20:1 | loudnorm true peak −1.5 |
| Metronome | audible in the headphones | never |

**Rule 7: no sound effects at all** (no pop, whoosh or chime on entries or at the end).

---

## 15. Export pipeline [doc + engine report]

1. Make sure each source has a cached **work file**: work_size 720×1280, CFR 30, SDR tonemap, GOP 15. This takes
   about 37 s for 8 files the first time.
2. The audio mix and master run first. env is computed once and passed to the segments.
3. **4 worker subprocesses** (`mvk render --range a:b`), each running x264 with `-threads 2`.
   - Segment boundaries fall on **integer frames**.
   - All segments use identical x264 params: `-g 30 -keyint_min 30 -sc_threshold 0`, video only.
   - Final: preset medium, crf 19, 30 fps. Draft: ultrafast, crf 28, 15 fps.
   - Readers work per clip and re-seek on loop wrap or segment start.
4. Join with `concat -c copy`, then mux the audio once: AAC 192k, `+faststart`.
   - Output `projects/<p>/renders/<output or name>.mp4`; a draft gets `_draft.mp4`.
5. Progress protocol on stdout: `@progress <0..1> <msg>` and `@done <path>`. Messages are UTF-8 Chinese.
   - The server polls the job: `{state: queued|running|done|error, progress, msg, url, error}`.
6. Timing for 30 s and 8 voices: draft 32 s; final 66 s with cached work files (104 s cold). The old single-process
   render took 6 to 8 minutes.
7. `POST frame {t}` returns final-look PNG stills (`render.stills`), for checking.

---

## 16. Media ingest (proxies) [doc]

On import or record, the server builds:
- A **proxy mp4**: the work_size framing at half size, 360×640, H.264 CFR 30, crf 24, GOP 15, `-bf 0`, no audio.
  - `constants.proxy_height` 480 is unused or stale.
- A **proxy wav**: 48 kHz mono s16, with the generic clean chain and RMS −20 dBFS.
- **peaks.json**: `{rate:100, dur, peaks:[0..127]}`, one absolute peak per 10 ms, scaled to the file's own max.

Notes:
- Re-importing the same content reuses the same file name (content hash).
- A failed proxy is not retried until restart or re-import.
- Video with no audio gets no wav and no peaks.
- Uploads are streamed in 1 MB chunks by Content-Length.

---

## 17. HTTP API (desktop contract) [doc: API.md, complete copy in reference-src]

Static routes:
- `/`
- `/web/*`
- `/fonts/*` (whitelist of the 4 fonts)
- `/tokens.css` (generated; keys starting with `_` are skipped)
- `/files/<p>/{media,proxy,renders}/*` (HTTP Range/206)

JSON routes:
- `GET /api/state`
- `POST /api/projects {title, artist?, layout?}`
- `GET|PUT /api/project/<p>`
- `POST …/import?name&track=key|new&at` (raw bytes)
- `POST …/record?track&at&latency&kind=av|a`
- `GET …/media` (returns the media map itself)
- `POST …/percent {track, pct}`
- `POST …/export {draft}` returns `{job}`
- `GET /api/job/<id>`
- `POST …/frame {t}` returns `{url}`
- `POST /api/settings {latency_ms?, last?}`

Errors are `{"error": "..."}` with a 4xx/5xx status.

---

## 18. Known bugs, quirks and pitfalls (from the session)

1. **The boot ignored `?p=`**, so a test session exported the creator's real project by accident. Fixed: `?p=` wins,
   then the last project, then the newest; test projects start with `_` and are hidden.
2. **The ruler showed "−0.5"**, because the view starts at t0 = −0.5. Fixed: ticks start at `max(0, …)`.
3. **ReferenceError every frame**: the restyle agent left `th` undefined in `stage.js pill()`. Fixed with
   `S.p?.theme?.bg`. Lesson: after touching canvas code, play in a real browser and watch the console.
4. **The empty project showed a black preview.** Fixed: a sunken light well.
5. **The v1 to v2 clip must cover the whole file.** Otherwise there is no picture during the 0.38 s pop-in.
6. **split_clip at a loop seam** made 0-length clips. Fixed with eps = 1e−3.
7. **PowerShell BOM**: JSON must be read as `utf-8-sig` (desktop only).
8. **`render.py` KeyError `music_end`** before the engine update. v2 derives music_end when it is missing.
9. **v1 projects got the new theme colors.** Fixed with LEGACY_THEME.
10. **Looped clip right-edge trim** changes the per-loop length, not the total. This is unresolved and probably
    surprising: consider trimming the total (adjusting loops) on mobile.
11. **Volume undo lag**: about 0.6 s until `_mixview` is refreshed.
12. `latency_ms` defaults to 0 (not null). The UI treats 0 as "not calibrated".
13. Docs written by one agent had wrong render times, a wrong proxy resolution and a nonexistent `_env` field; they were
    corrected. Distrust the docs' numbers unless they appear here.
14. **Never tested in a real browser**: real mic/camera recording, latency calibration, and dragging the volume line.
15. `align --write` moves `enter` along with the clips (via `shift_track`).
16. Proxy peaks are scaled per file, so waveform heights are not comparable across tracks.
17. A `lead_forward`/`bass_heavy` preset does nothing unless a track's `role` or `key` is `lead`/`bass`. New tracks are
    `v1…`.
18. The grid is full after 7 voices (grid_lead) or 8 (grid). An extra voice gets slot null and is not shown in the video.

---

## 19. User preferences and dislikes

What the creator said:
- **Very little text.** Small tasteful icons, minimal lines, comfortable colors. Every control should be obvious at a
  glance. Simple to pick up.
- **Disliked the dark theme**: they asked for pure white minimalism plus soft 3-D depth, with buttons that feel like
  real physical devices.
  - Use only their 5 colors (`#EDAFB8 #F7E1D7 #DEDBD2 #B0C4B1 #4A5759`) on white.
  - The Uiverse form (Praashoo7/brave-moose-56) was a **style reference only**: "不需要這個Uiverse表單 我只是要你學習看看這種UI風格".
  - Copied ideas: inset 25px wells for inputs, LCD and fader; raised keys that press in; latched toggles with a small
    LED; shadows instead of borders.
- **Plan before building**: discuss among multiple role agents (musician, producer, engineers, UI/UX, architect), decide
  what is hard-linked versus templated to save future tokens, then build in parallel.

Standing rules from the repo:
- **No sound effects** (Rule 7). Entries land on the music.
- **Volume as percent multipliers**, cumulative, with history kept (Rule 8).
- **Ask which take is the lead**; never guess from pitch (Rule 8).
- **Private**: recordings and renders never leave the machine (Rule 9).
- No burned-in lyrics; never list lyrics.
- Only open-source fonts (Rule 6).
- **Text never covers faces** (Rule 1). The opening title shows only at the top of the full-screen lead, from 0.2 to
  1.7 s.

From the musician role (design input, not the user):
- Must-haves: metronome and count-in, hearing existing tracks while recording, latency compensation, per-bar looping
  (for example a 4-bar bass line) with re-record of just that part, and multiple takes per track.
- Never: lots of text or deep menus; discovering only after recording that the parts are out of sync with no way to
  fine-tune; a small edit forcing a full re-render.

---

## 20. Not built or deferred in v1 (candidate PWA backlog)

- EQ/denoise UI.
- Auto-align button (the CLI `mvk align` exists).
- Face-crop drag.
- Volume automation curves.
- 16:9 and 1:1 layouts.
- Punch-in.
- Multi-take switching.
- Tap-tempo.
- UI for lead, layout and mix preset.
- Preview glow ring, opening and end card.
- Port auto-switching (desktop).
- A live record waveform (spec'd, status unknown).

---

## 21. Porting notes (suggestions, not from the session)

- Keep the single-source idea:
  - One TS module for schema/time/layout/mix params, shared by the UI and an export worker.
  - Port `time.test.mjs` cases plus the formulas above as golden tests.
  - Port `render.py` v1 compose math for the canvas exporter.
- Export on device options:
  - (a) WebCodecs `VideoEncoder` plus an mp4 muxer, with an OfflineAudioContext mix. This needs a loudnorm
    approximation, for example an integrated-LUFS measurement plus gain plus a true-peak limiter.
  - (b) ffmpeg.wasm (slow on phones).
  - Keep a 15 fps draft mode.
- iOS Safari: MediaRecorder gives `video/mp4` (H.264/AAC), not webm, so add mp4 to the mime candidates. getUserMedia
  constraints for disabling AGC/NS may be ignored. AudioWorklet is available.
- Latency is larger on mobile and Bluetooth is common: keep calibration and the 150 ms warning.
- Storage: OPFS or IndexedDB for media, proxies and peaks; the project JSON stays the same shape (v2) so desktop and
  mobile can exchange it.

---

## 22. Reference source index (`docs/reference-src/`, paths mirror the original repo)

Complete (verbatim final or as-written content):
- `mvk/loopstation/defaults.json`: final, after both restyle edits.
- `mvk/loopstation/DESIGN.md`
- `mvk/loopstation/FILEMAP.md`
- `mvk/loopstation/web/README.md`
- `.claude/skills/loopstation/SKILL.md`
- `templates/project.json`, `templates/layouts/{grid_lead,grid}.json`, `templates/mix/{acapella,lead_forward,bass_heavy,dry_close,hall}.json`
- `docs/acapella-workflow.html`: the how-to page, with both later edits.
- `Rule.md`, `經驗紀錄.md`: repo rules and lessons log.
- `projects/neu_roses/project.json`: a v1 example project.

Snapshots (marked at the top):
- `mvk/schema.py`: near-complete; LEGACY_THEME (about 4 lines) is missing.
- `mvk/loopstation/API.md`
- `mvk/loopstation/web/index.html`: missing the later LED markup.

Original v1 engine (superseded, but the exact math source):
- `v1-original/mvk/render.py`
- `v1-original/mvk/common.py`
- `v1-original/mvk/__main__.py`
- `v1-original/mvk/fonts.py`: comment mojibake noted.

Historical (replaced by the white restyle):
- `historical/mvk/loopstation/web/app.css`: dark version plus the first edits.
- `historical/mvk/loopstation/web/device.css`: the lead's first draft.

Partial (line-numbered fragments with gap markers):
- web/js: `gestures.js`, `recorder.js`, `trackhead.js`, `stage.js`, `actions.js`, `topbar.js`, `timeline.js`,
  `main.js`, `transport.js`, `dropzone.js`, `metronome.js`, `latency.js`, `ui.js`, `api.js`, `store.js`, `time.js`,
  `time.test.mjs`.
- `mvk/loopstation/{api.py, server.py, jobs.py}`

Never visible (written by sub-agents):
- `mvk/layout.py`, `mvk/mix.py`, the new `mvk/render.py`, `mvk/loopstation/media.py`.
- Most of `jobs.py`, `server.py` and `api.py`.
- `web/icons.svg`, the final `app.css` and `device.css`.
- `store.js`, `time.js`, `scene.js`, `audio.js`, `ui.js`, `api.js`, `transport.js` (beyond a few lines), and most of
  `timeline.js`, `topbar.js`, `dropzone.js`, `latency.js`, `metronome.js`.
