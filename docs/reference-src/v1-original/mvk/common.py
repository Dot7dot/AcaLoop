# ORIGINAL v1 file (full read, 131 lines): Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
# May have been changed later (e.g. Project/probe helpers used by Loopstation); later state not visible.
"""Shared helpers: paths, project config, ffmpeg, audio loading.

Time model (read this first)
----------------------------
* ref  = song time on the REFERENCE take's clock (usually the bass / first chord voice).
* own  = time inside one take's file.   own = ref + off   (off = track "off" + its group shift)
* video t = ref - r0                    (r0 = the ref time where the video starts)

Every analysis command prints ref AND video times so you never mix them up.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
FONTS = ROOT / "fonts"
PROJECTS = ROOT / "projects"
WHISPER_DIR = ROOT / "models" / "whisper"


def ffmpeg_bin(name="ffmpeg"):
    exe = shutil.which(name)
    if not exe:
        sys.exit(f"[mvk] {name} not found on PATH. Install it:  winget install Gyan.FFmpeg")
    return exe


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


# ---------------------------------------------------------------- project
class Project:
    def __init__(self, name_or_path):
        p = Path(name_or_path)
        if not p.exists():
            p = PROJECTS / name_or_path
        if p.is_file():
            p = p.parent
        if not (p / "project.json").exists():
            sys.exit(f"[mvk] no project.json in {p}")
        self.dir = p
        self.cfg = json.loads((p / "project.json").read_text(encoding="utf-8"))
        self.media = (p / self.cfg.get("media_dir", "media")).resolve()
        self.cache = p / "cache"
        self.work = p / "work"                      # 16 kHz analysis wavs, words.json, plots
        self.renders = p / "renders"
        for d in (self.cache, self.work, self.renders):
            d.mkdir(exist_ok=True)
        shifts = self.cfg.get("group_shift", {})
        self.tracks = []
        for tr in self.cfg["tracks"]:
            t = dict(tr)
            t.setdefault("group", "")
            t["off_total"] = float(t.get("off", 0.0)) + float(shifts.get(t["group"], 0.0))
            self.tracks.append(t)
        tm = self.cfg.get("timing", {})
        self.r0 = float(tm.get("r0", 0.0))

    def track(self, key):
        for t in self.tracks:
            if t["key"] == key:
                return t
        sys.exit(f"[mvk] unknown track key '{key}'. keys: {', '.join(t['key'] for t in self.tracks)}")

    def keys(self, arg=None):
        if not arg:
            return [t["key"] for t in self.tracks]
        return [k.strip() for k in arg.split(",") if k.strip()]

    def src(self, tr):
        return self.media / tr["file"]

    def save(self):
        out = dict(self.cfg)
        (self.dir / "project.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")

    def vt(self, ref):
        """ref time -> video time"""
        return ref - self.r0


# ---------------------------------------------------------------- audio
def analysis_wav(prj, tr, sr=16000):
    """16 kHz mono wav of a take (cached in work/)."""
    out = prj.work / f"{tr['key']}.wav"
    src = prj.src(tr)
    if not out.exists() or out.stat().st_mtime < src.stat().st_mtime:
        run([ffmpeg_bin(), "-v", "error", "-y", "-i", str(src), "-vn", "-ac", "1", "-ar", str(sr), str(out)])
    return out


def load_mono(prj, tr, sr=16000):
    import wave
    w = wave.open(str(analysis_wav(prj, tr, sr)))
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    return x, w.getframerate()


def probe(path):
    out = subprocess.check_output([ffmpeg_bin("ffprobe"), "-v", "error", "-print_format", "json",
                                   "-show_streams", "-show_format", str(path)])
    js = json.loads(out)
    v = next((s for s in js["streams"] if s["codec_type"] == "video"), None)
    info = {"duration": float(js["format"].get("duration", 0))}
    if v:
        w, h = int(v["width"]), int(v["height"])
        rot = 0
        for sd in v.get("side_data_list", []) or []:
            if "rotation" in sd:
                rot = int(sd["rotation"])
        rot = int(v.get("tags", {}).get("rotate", rot))
        if abs(rot) % 180 == 90:
            w, h = h, w
        info.update(width=w, height=h, fps=v.get("r_frame_rate"),
                    hdr=v.get("color_transfer") in ("smpte2084", "arib-std-b67"),
                    color_transfer=v.get("color_transfer"))
    return info


NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def note_name(midi):
    m = int(round(midi))
    return NOTE[m % 12] + str(m // 12 - 1)

