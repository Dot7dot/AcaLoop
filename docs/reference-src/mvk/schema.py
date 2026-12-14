# NEAR-COMPLETE SNAPSHOT: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
# Lead's Write + split_clip eps fix + utf-8-sig read fix. The final file is ~4 lines longer:
# the engine agent added LEGACY_THEME (old built-in theme used to fill v1 projects) - not visible.
"""project.json v2 - the ONLY definition of the project format (why: mvk/loopstation/DESIGN.md section 4).

Time model
    ref     = song clock (seconds).   video t = ref - timing.r0
    clip    = {"id", "file", "in", "out", "at", "loops"}: plays file[in:out] starting at ref `at`, `loops` times.
              own(ref) = in + ((ref - at) mod (out - in))   for  at <= ref < at + (out - in) * loops
    track   = one voice part: label en/zh, color, slot (grid cell), mix (gain_db, vol[], pan, hp, eq, mute) + clips[].
    enter   = ref time the voice's pop-in animation LANDS; audio opens at enter - audio_lead.
              Missing -> first clip's at + audio_lead.
Legacy (v1) tracks have file/off/group instead of clips; normalize() turns each into one clip covering the whole file
(at = -off_total, in = 0, out = duration), so `mvk render` output is unchanged.  In v2 clips are the truth and
track.file/off are DERIVED (first clip) for the analysis commands; to move audio in time use shift_track / shift_group.
Rule 8 (volume words) lives here: apply_percent / vol_mult / track_gain_db.
"""
import copy
import json
import math
import uuid
from functools import lru_cache
from pathlib import Path

VERSION = 2
ROOT = Path(__file__).resolve().parents[1]
DEFAULTS_PATH = Path(__file__).resolve().parent / "loopstation" / "defaults.json"
TEMPLATES = ROOT / "templates"


@lru_cache(maxsize=1)
def defaults():
    return json.loads(DEFAULTS_PATH.read_text(encoding="utf-8-sig"))


def const(name):
    return defaults()["constants"][name]


def hex_rgb(h):
    h = h.lstrip("#")
    return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


def load_template(kind, name):
    """templates/<kind>/<name>.json  (kind: layouts | mix)  or templates/project.json (kind='project')."""
    p = TEMPLATES / "project.json" if kind == "project" else TEMPLATES / kind / f"{name}.json"
    return json.loads(p.read_text(encoding="utf-8-sig"))


def list_templates(kind):
    return sorted(p.stem for p in (TEMPLATES / kind).glob("*.json"))


# ---------------------------------------------------------------- clips
def new_id():
    return "c" + uuid.uuid4().hex[:7]


def new_clip(file, t_in, t_out, at, loops=1):
    return {"id": new_id(), "file": file, "in": round(float(t_in), 4), "out": round(float(t_out), 4),
            "at": round(float(at), 4), "loops": max(1, int(loops))}


def clip_span(c):
    return max(0.0, float(c["out"]) - float(c["in"]))


def clip_len(c):
    return clip_span(c) * max(1, int(c.get("loops", 1)))


def clip_end(c):
    return float(c["at"]) + clip_len(c)


def clip_own(c, ref):
    """File time of clip c at ref time, or None if the clip is not sounding then."""
    span = clip_span(c)
    if span <= 0 or ref < c["at"] or ref >= clip_end(c):
        return None
    return float(c["in"]) + math.fmod(ref - float(c["at"]), span)


def active_clip(tr, ref):
    """(clip, own) of the clip sounding at ref, else (None, None). Later clips win on overlap."""
    for c in reversed(tr.get("clips", [])):
        own = clip_own(c, ref)
        if own is not None:
            return c, own
    return None, None


def frame_source(tr, ref, fps=30):
    """(file, own) of the picture to SHOW for a track at ref: the sounding clip, else hold the last frame of the
    previous clip, else the first frame of the next one. (None, None) if the track has no clips."""
    c, own = active_clip(tr, ref)
    if c:
        return c["file"], own
    clips = sorted(tr.get("clips", []), key=lambda k: k["at"])
    if not clips:
        return None, None
    before = [k for k in clips if clip_end(k) <= ref]
    if before:
        k = max(before, key=clip_end)
        return k["file"], max(float(k["in"]), float(k["out"]) - 1.0 / fps)
    k = clips[0]
    return k["file"], float(k["in"])


def split_clip(c, ref):
    """Cut clip c at ref -> (left, right) or None if ref is not strictly inside it. Loops are unrolled first."""
    if not (c["at"] < ref < clip_end(c)):
        return None
    span, k = clip_span(c), int((ref - c["at"]) // clip_span(c))
    own = clip_own(c, ref)
    eps = 1e-3
    left = [dict(c, loops=k)] if k > 0 else []         # whole loops before the loop containing the cut
    if own - c["in"] > eps:
        left.append(new_clip(c["file"], c["in"], own, c["at"] + k * span))
    right = [new_clip(c["file"], own, c["out"], ref)] if c["out"] - own > eps else []
    rest = int(c.get("loops", 1)) - k - 1
    if rest > 0:
        right.append(new_clip(c["file"], c["in"], c["out"], c["at"] + (k + 1) * span, rest))
    return left, right


def shift_track(tr, dt):
    for c in tr.get("clips", []):
        c["at"] = round(float(c["at"]) + dt, 4)
    if tr.get("enter") is not None:
        tr["enter"] = round(float(tr["enter"]) + dt, 4)


def shift_group(cfg, group, dt):
    """Rule 7.3: a timing fix moves the whole group that was recorded/aligned together."""
    for tr in cfg["tracks"]:
        if tr.get("group") == group:
            shift_track(tr, dt)


# ---------------------------------------------------------------- volume (Rule 8)
def vol_mult(tr):
    m = 1.0
    for v in (tr.get("vol", 1.0) if isinstance(tr.get("vol", 1.0), list) else [tr.get("vol", 1.0)]):
        m *= float(v)
    return m


def track_gain_db(tr):
    """gain_db (dB) plus the vol multipliers. 'raise X %' = *(1+X/100), 'lower X %' = *(1-X/100)."""
    m = vol_mult(tr)
    return float(tr.get("gain_db", 0.0)) + (20 * math.log10(m) if m > 0 else -120.0)


def apply_percent(tr, pct, note=""):
    """Creator says '+50 %' -> pct=50; '-30 %' -> pct=-30. Multiplies onto the CURRENT volume and keeps history."""
    mult = round(1 + float(pct) / 100, 4)
    vol = tr.get("vol", [])
    vol = list(vol) if isinstance(vol, list) else [vol]
    vol.append(mult)
    tr["vol"] = vol
    hist = tr.get("vol_history", [])
    hist = [hist] if isinstance(hist, str) else list(hist)
    hist.append(f"{'+' if pct >= 0 else ''}{pct:g}%" + (f" ({note})" if note else ""))
    tr["vol_history"] = hist
    return tr


def undo_percent(tr):
    if isinstance(tr.get("vol"), list) and tr["vol"]:
        tr["vol"].pop()
        if isinstance(tr.get("vol_history"), list) and tr["vol_history"]:
            tr["vol_history"].pop()
    return tr


# ---------------------------------------------------------------- derived values
def track_enter(tr, timing):
    if tr.get("enter") is not None:
        return float(tr["enter"])
    clips = tr.get("clips", [])
    lead = float(timing.get("audio_lead", const("audio_lead")))
    return (min(float(c["at"]) for c in clips) + lead) if clips else float(timing.get("r0", 0.0))


def music_end(cfg):
    tm = cfg.get("timing", {})
    if tm.get("music_end") is not None:
        return float(tm["music_end"])
    ends = [clip_end(c) for t in cfg["tracks"] if not t.get("mute") for c in t.get("clips", [])]
    return max(ends) if ends else float(tm.get("r0", 0.0)) + 1.0


def grid_cells(layout):
    """Free voice cells [r, c] of a layout, row-major, excluding the lead block and the title tile."""
    used = set()
    if layout.get("lead"):
        r, c, rs, cs = (list(layout["lead"]) + [1, 1])[:4]
        used |= {(r + i, c + j) for i in range(rs) for j in range(cs)}
    if layout.get("tile"):
        used.add(tuple(layout["tile"][:2]))
    return [[r, c] for r in range(layout["rows"]) for c in range(layout["cols"]) if (r, c) not in used]


def new_track(cfg, file=None, clip=None):
    """Append a voice with the next free colour / slot / key. Returns the track."""
    n = len(cfg["tracks"])
    keys = {t["key"] for t in cfg["tracks"]}
    k = n + 1
    while f"v{k}" in keys:
        k += 1
    tr = {"key": f"v{k}", "en": f"VOICE {k}", "zh": "", "clips": [clip] if clip else [],
          "gain_db": 0.0, "vol": [], "pan": 0.0, "hp": 80, "mute": False}
    cfg["tracks"].append(tr)
    _fill(cfg)
    return tr


def _fill(cfg):
    pal = defaults()["voices"]
    lay = cfg["layout"]
    taken = {tuple(t["slot"]) for t in cfg["tracks"] if isinstance(t.get("slot"), list)}
    free = [c for c in grid_cells(lay) if tuple(c) not in taken]
    has_lead = any(t.get("slot") == "lead" for t in cfg["tracks"])
    for i, tr in enumerate(cfg["tracks"]):
        tr.setdefault("color", hex_rgb(pal[i % len(pal)]))
        tr.setdefault("en", tr["key"].upper())
        tr.setdefault("zh", "")
        if "slot" not in tr or tr["slot"] is None:
            if lay.get("lead") and not has_lead:
                tr["slot"], has_lead = "lead", True
            else:
                tr["slot"] = free.pop(0) if free else None
        if tr["slot"] == "lead" and not lay.get("lead"):
            tr["slot"] = free.pop(0) if free else None


# ---------------------------------------------------------------- normalize
def normalize(cfg, dur=None):
    """Return a NEW v2 config with every default filled in.  dur(file) -> seconds (needed for v1 tracks)."""
    cfg = copy.deepcopy(cfg)
    cfg.setdefault("title", "")
    cfg.setdefault("artist", "")
    cfg.setdefault("media_dir", "media")
    cfg.setdefault("tracks", [])
    cv = cfg.setdefault("canvas", {})
    cv.setdefault("w", const("canvas")[0]); cv.setdefault("h", const("canvas")[1]); cv.setdefault("fps", const("fps"))
    cfg.setdefault("work_size", const("work_size"))
    for k, v in defaults()["video_theme"].items():
        cfg.setdefault("theme", {}).setdefault(k, v)
    lay = cfg.setdefault("layout", {})
    for k, v in load_template("layouts", lay.get("template", "grid_lead"))["layout"].items():
        lay.setdefault(k, v)
    tm = cfg.setdefault("timing", {})
    tm.setdefault("r0", 0.0)
    for k in ("anim", "audio_lead", "end_card"):
        tm.setdefault(k, const(k))
    mx = cfg.setdefault("mix", {})
    mx.setdefault("lufs", const("lufs")); mx.setdefault("tp", const("tp")); mx.setdefault("denoise", -30)
    cfg.setdefault("tempo", {"bpm": 0, "beats": 4, "anchor": 0.0})
    shifts = cfg.get("group_shift", {})
    for tr in cfg["tracks"]:
        tr.setdefault("group", "")
        if not tr.get("clips"):
            if tr.get("file"):                          # v1 -> one clip over the whole file
                off_total = float(tr.get("off", 0.0)) + float(shifts.get(tr["group"], 0.0))
                d = float(dur(tr["file"])) if dur else 600.0
                tr["clips"] = [new_clip(tr["file"], 0.0, d, -off_total)]
            else:
                tr["clips"] = []
        for c in tr["clips"]:
            c.setdefault("id", new_id())
            c.setdefault("loops", 1)
        if tr["clips"]:                                 # derived legacy fields for the analysis commands
            c0 = min(tr["clips"], key=lambda k: k["at"])
            tr["file"] = c0["file"]
            tr["off"] = round(float(c0["in"]) - float(c0["at"]) - float(shifts.get(tr["group"], 0.0)), 4)
    _fill(cfg)
    cfg["v"] = VERSION
    return cfg


def strip_runtime(cfg):
    """Drop server-computed keys (leading '_') before saving."""
    out = {k: v for k, v in cfg.items() if not k.startswith("_")}
    out["tracks"] = [{k: v for k, v in t.items() if not k.startswith("_")} for t in cfg.get("tracks", [])]
    return out


def new_project(title="", artist="", layout="grid_lead"):
    cfg = load_template("project", None)
    cfg["title"], cfg["artist"] = title, artist
    cfg["layout"] = {"template": layout}
    t = cfg.setdefault("texts", {})
    if title:
        t.setdefault("tile", ["A CAPPELLA COVER", title, artist, "一人多聲部 · 阿卡貝拉"])
        t.setdefault("opening", [title, "A CAPPELLA COVER · 阿卡貝拉翻唱"])
        t.setdefault("end", ["謝謝收聽", "THANKS FOR LISTENING", f"{title} - {artist} (cover)" if artist else title])
    return normalize(cfg)


def apply_mix_preset(cfg, name):
    """templates/mix/<name>.json: {"mix": {...}, "tracks": {"*": {...}, "<key or role>": {...}}}"""
    p = load_template("mix", name)
    cfg.setdefault("mix", {}).update(p.get("mix", {}))
    for tr in cfg["tracks"]:
        for sel in ("*", tr.get("role", ""), tr["key"]):
            tr.update(p.get("tracks", {}).get(sel, {}))
    cfg["mix"]["preset"] = name
    return cfg
