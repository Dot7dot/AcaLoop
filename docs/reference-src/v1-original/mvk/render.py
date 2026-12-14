# ORIGINAL v1 (pre-Loopstation) file: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
# Superseded: render.py was split into layout.py + mix.py + a new render.py (not visible). Kept for the exact layout/animation/tile math.
"""Multi-take a cappella compositor (9:16 grid, voices join one by one).

Generalised from the Neu Roses build (projects/neu_roses). Everything comes from project.json:
the first track opens full screen, then shrinks into its "lead" rect when the second voice joins;
each later voice pops into its grid cell and LANDS exactly on its "enter" time (ref clock).
Audio: per-take cleanup chain -> loudness match -> gain/vol -> pan -> room -> 2-pass loudnorm.
No sound effects anywhere (Rule 7: music videos carry only the music).
"""
import hashlib
import json
import subprocess

import numpy as np
from PIL import Image, ImageDraw

from .common import Project, ffmpeg_bin, run
from .fonts import load_pil_font

SR = 48000
HDR_TONEMAP = ("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,"
               "zscale=t=bt709:m=bt709:r=tv,format=yuv420p,")


# ---------------------------------------------------------------- settings
class Spec:
    def __init__(self, prj: Project):
        c = prj.cfg
        cv = c.get("canvas", {})
        self.W, self.H, self.FPS = cv.get("w", 1080), cv.get("h", 1920), cv.get("fps", 30)
        self.SW, self.SH = c.get("work_size", [720, 1280])
        th = c.get("theme", {})
        self.BG = tuple(th.get("bg", [22, 12, 17]))
        self.ACCENT = tuple(th.get("accent", [255, 92, 138]))
        self.TILE_BG = tuple(th.get("tile_bg", [40, 20, 30]))
        self.TEXT = tuple(th.get("text", [255, 240, 244]))
        self.MUTED = tuple(th.get("muted", [230, 190, 205]))
        self.PH_BG = tuple(th.get("placeholder", [34, 20, 27]))
        lay = c.get("layout", {})
        self.COLS, self.ROWS, self.M = lay.get("cols", 3), lay.get("rows", 4), lay.get("margin", 12)
        self.RADIUS = lay.get("radius", 30)
        self.CW = (self.W - (self.COLS + 1) * self.M) / self.COLS
        self.CH = (self.H - (self.ROWS + 1) * self.M) / self.ROWS
        self.LEAD_RECT = self.cell(*lay.get("lead", [0, 0, 2, 2]))
        self.TILE_RECT = self.cell(*lay["tile"]) if lay.get("tile", [0, 2]) else None
        tm = c.get("timing", {})
        self.R0 = prj.r0
        self.MUSIC_END = float(tm["music_end"])
        self.FADE = tuple(tm.get("fade", [self.MUSIC_END - 0.8, self.MUSIC_END + 0.2]))
        self.TOTAL = self.MUSIC_END - self.R0 + float(tm.get("end_card", 1.9))
        self.ANIM = float(tm.get("anim", 0.38))
        self.AUDIO_LEAD = float(tm.get("audio_lead", 0.12))
        mx = c.get("mix", {})
        self.LUFS, self.TP = mx.get("lufs", -14), mx.get("tp", -1.5)
        self.ROOM = mx.get("room", "aecho=0.85:0.8:41|73|109|151:0.22|0.15|0.10|0.06")
        self.DENOISE = mx.get("denoise", -30)
        self.TEXTS = c.get("texts", {})
        self.TRACKS = prj.tracks
        self.N = len(self.TRACKS)

    def cell(self, r, c, rs=1, cs=1):
        M = self.M
        return (M + c * (self.CW + M), M + r * (self.CH + M), cs * self.CW + (cs - 1) * M, rs * self.CH + (rs - 1) * M)

    def target(self, tr):
        return self.LEAD_RECT if tr["slot"] == "lead" else self.cell(*tr["slot"])


# ---------------------------------------------------------------- audio
def track_gain_db(tr):
    """gain_db (dB) and vol (linear multiplier, e.g. 1.5 = '+50 %', 0.7 = '-30 %') stack."""
    db = float(tr.get("gain_db", 0.0))
    for v in np.atleast_1d(tr.get("vol", 1.0)):
        db += 20 * np.log10(float(v))
    return db


def prep_audio(prj, sp, tr):
    chain = (f"highpass=f={tr.get('hp', 80)},afftdn=nf={sp.DENOISE},"
             "acompressor=threshold=-22dB:ratio=2.5:attack=10:release=160:makeup=1.5")
    if tr.get("eq"):
        chain += "," + tr["eq"]
    h = hashlib.md5((tr["file"] + chain).encode()).hexdigest()[:10]
    a = prj.cache / f"{tr['key']}_{h}.f32"
    if not a.exists():
        run([ffmpeg_bin(), "-v", "error", "-y", "-i", str(prj.src(tr)), "-vn", "-af", chain,
             "-ac", "1", "-ar", str(SR), "-f", "f32le", str(a)])
    x = np.fromfile(a, dtype=np.float32)
    blk = x[: len(x) // 480 * 480].reshape(-1, 480)
    rms = np.sqrt((blk ** 2).mean(1))
    act = rms[rms > np.percentile(rms, 60)]
    return x * (10 ** (-20 / 20) / (np.sqrt((act ** 2).mean()) + 1e-9)) * 10 ** (track_gain_db(tr) / 20)


def build_mix(prj, sp):
    N = int(sp.TOTAL * SR)
    t = np.arange(N) / SR + sp.R0
    mix = np.zeros((N, 2), np.float32)
    env = []
    fo = np.clip((sp.FADE[1] - t) / (sp.FADE[1] - sp.FADE[0]), 0, 1)
    fo = 0.5 - 0.5 * np.cos(np.pi * fo)
    hop = SR // sp.FPS
    for tr in sp.TRACKS:
        x = prep_audio(prj, sp, tr)
        idx = np.round((t + tr["off_total"]) * SR).astype(int)
        ok = (idx >= 0) & (idx < len(x))
        track = np.zeros(N, np.float32)
        track[ok] = x[idx[ok]]
        enter = tr.get("enter", sp.R0)
        g = np.clip((t - (enter - sp.AUDIO_LEAD)) / 0.08, 0, 1)
        if tr.get("mute"):
            g = g * 0
        track *= (g * g * (3 - 2 * g) * fo).astype(np.float32)
        th = (tr.get("pan", 0.0) + 1) * np.pi / 4
        mix[:, 0] += track * np.cos(th) * np.sqrt(2)
        mix[:, 1] += track * np.sin(th) * np.sqrt(2)
        e = np.sqrt((track[: N // hop * hop].reshape(-1, hop) ** 2).mean(1))
        env.append(np.clip(e / (np.percentile(e[e > 1e-4], 95) + 1e-9), 0, 1) if (e > 1e-4).any() else e)
    return mix, env


def master(prj, sp, mix):
    raw = prj.cache / "mix_raw.f32"
    mix.tofile(raw)
    pre = ["-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", str(raw)]
    room = (sp.ROOM + ",") if sp.ROOM else ""
    ln0 = f"loudnorm=I={sp.LUFS}:TP={sp.TP}:LRA=11"
    meas = subprocess.run([ffmpeg_bin(), "-hide_banner", "-nostats", *pre, "-af", f"{room}{ln0}:print_format=json",
                           "-f", "null", "-"], capture_output=True, text=True).stderr
    js = json.loads(meas[meas.rindex("{"):meas.rindex("}") + 1])
    ln = (f"{ln0}:measured_I={js['input_i']}:measured_TP={js['input_tp']}:measured_LRA={js['input_lra']}:"
          f"measured_thresh={js['input_thresh']}:offset={js['target_offset']}:linear=true")
    wav = prj.cache / "mix.wav"
    run([ffmpeg_bin(), "-v", "error", "-y", *pre, "-af", f"{room}{ln}", "-ar", str(SR), str(wav)])
    return wav


# ---------------------------------------------------------------- layout & graphics
def ease_io(u):
    return 4 * u ** 3 if u < 0.5 else 1 - (-2 * u + 2) ** 3 / 2


def ease_back(u, s=1.8):
    u -= 1
    return 1 + (s + 1) * u ** 3 + s * u ** 2


def lerp(a, b, u):
    return tuple(x + (y - x) * u for x, y in zip(a, b))


def state(sp, ref):
    """panels [(i, rect, alpha)], grid alpha, corner radius."""
    first = (sp.TRACKS[1]["enter"] if sp.N > 1 else sp.MUSIC_END) - sp.ANIM
    e0 = ease_io(min(1, max(0, (ref - first) / sp.ANIM)))
    panels = [(0, lerp((0, 0, sp.W, sp.H), sp.LEAD_RECT, e0), 1.0)]
    for i, tr in enumerate(sp.TRACKS[1:], 1):
        st = tr["enter"] - sp.ANIM                   # pop-in lands exactly on the musical entry
        if ref < st:
            continue
        u = min(1, (ref - st) / sp.ANIM)
        x, y, w, h = sp.target(tr)
        s = 0.5 + 0.5 * ease_back(u)
        panels.append((i, (x + w * (1 - s) / 2, y + h * (1 - s) / 2, w * s, h * s), min(1, u * 2.5)))
    return panels, e0, sp.RADIUS * e0


_mask = {}


def rmask(w, h, r, ring=0):
    key = (w, h, r, ring)
    if key not in _mask:
        ss = 3
        im = Image.new("L", (w * ss, h * ss), 0)
        d = ImageDraw.Draw(im)
        if ring:
            d.rounded_rectangle([0, 0, w * ss - 1, h * ss - 1], r * ss, outline=255, width=ring * ss)
        else:
            d.rounded_rectangle([0, 0, w * ss - 1, h * ss - 1], r * ss, fill=255)
        _mask[key] = im.resize((w, h), Image.LANCZOS)
        if len(_mask) > 96:
            _mask.pop(next(iter(_mask)))
    return _mask[key]


def crop_box(sp, tr, w, h):
    """Crop of the work-size frame that keeps the face (x, y, face height) in frame."""
    SW, SH = sp.SW, sp.SH
    fx, fy, fh = tr.get("face", [SW / 2, SH * 0.4, SH * 0.3])
    a = w / h
    ch = min(SH, SW / a, max(fh * 2.2, h * 0.67))
    cw = ch * a
    cx = min(max(fx, cw / 2), SW - cw / 2)
    cy = min(max(fy + 0.10 * ch, ch / 2), SH - ch / 2)
    return (max(0.0, cx - cw / 2), max(0.0, cy - ch / 2), min(SW, cx + cw / 2), min(SH, cy + ch / 2))


def pill(tr, maxw):
    size = 24
    while True:
        fe, fz = load_pil_font("montserrat", size), load_pil_font("gensen_bold", size)
        pad, gap = 16, 9
        we, wz = fe.getbbox(tr["en"])[2], fz.getbbox(tr.get("zh", ""))[2] if tr.get("zh") else 0
        w, h = pad * 2 + we + (gap + wz if wz else 0), int(size * 1.75)
        if w <= maxw or size <= 16:
            break
        size -= 1
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, w - 1, h - 1], h // 2, fill=tuple(tr["color"]) + (238,))
    d.text((pad, h // 2), tr["en"], font=fe, fill=(28, 14, 20), anchor="lm")
    if wz:
        d.text((pad + we + gap, h // 2 + 1), tr["zh"], font=fz, fill=(28, 14, 20), anchor="lm")
    return im


def title_tile(sp, count):
    w, h = int(round(sp.TILE_RECT[2])), int(round(sp.TILE_RECT[3]))
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, w - 1, h - 1], sp.RADIUS, fill=sp.TILE_BG + (255,), outline=sp.ACCENT + (150,), width=2)
    cx, k = w // 2, h / 460                          # designed for a 460 px tall cell
    tl = sp.TEXTS.get("tile", ["A CAPPELLA COVER", "Song", "Artist", "一人多聲部 · 阿卡貝拉"])
    f = load_pil_font
    d.text((cx, 46 * k), tl[0], font=f("montserrat", 20 * k), fill=sp.ACCENT, anchor="mm")
    big = 46 * k
    while f("montserrat", big).getbbox(tl[1])[2] > w - 30 and big > 20:
        big -= 2
    d.text((cx, 104 * k), tl[1], font=f("montserrat", big), fill=sp.TEXT, anchor="mm")
    d.text((cx, 148 * k), tl[2], font=f("montserrat", 22 * k), fill=sp.MUTED, anchor="mm")
    d.line([(cx - 50, 180 * k), (cx + 50, 180 * k)], fill=sp.ACCENT, width=3)
    d.text((cx, 218 * k), tl[3], font=f("gensen_bold", 24 * k), fill=sp.TEXT, anchor="mm")
    d.text((cx, 300 * k), f"{count}/{sp.N}", font=f("montserrat", 80 * k), fill=sp.ACCENT, anchor="mm")
    d.text((cx, 366 * k), sp.TEXTS.get("counter_label", "VOICES 聲部"), font=f("gensen_bold", 22 * k),
           fill=sp.MUTED, anchor="mm")
    step = min(32, (w - 40) / max(1, sp.N))
    for j in range(sp.N):
        x = cx + (j - (sp.N - 1) / 2) * step
        r = min(9, step * 0.3)
        d.ellipse([x - r, 412 * k - r, x + r, 412 * k + r],
                  fill=(tuple(sp.TRACKS[j]["color"]) if j < count else (80, 50, 62)))
    return im


def placeholder(sp, w, h):
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, w - 1, h - 1], sp.RADIUS, fill=sp.PH_BG + (255,), outline=(90, 60, 72, 255), width=2)
    cx, cy = w // 2, h // 2
    c = (110, 75, 88, 255)
    d.ellipse([cx - 30, cy - 30, cx + 30, cy + 30], outline=c, width=3)
    d.line([(cx - 13, cy), (cx + 13, cy)], fill=c, width=4)
    d.line([(cx, cy - 13), (cx, cy + 13)], fill=c, width=4)
    return im


def text_block(W, lines, h):
    """lines: [text, font_key, size, rgb, y]"""
    im = Image.new("RGBA", (W, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for txt, key, size, fill, y in lines:
        d.text((W // 2, y), txt, font=load_pil_font(key, size), fill=tuple(fill), anchor="mm",
               stroke_width=max(3, size // 14), stroke_fill=(16, 8, 12))
    return im


def fade(t, a, b, c, d):
    if t < a or t > d:
        return 0.0
    if t < b:
        return (t - a) / (b - a)
    if t > c:
        return (d - t) / (d - c)
    return 1.0


def alpha_of(im, a):
    return im.split()[3].point(lambda v: int(v * a))


class Assets:
    def __init__(self, sp):
        self.pills = [pill(tr, int(sp.CW) - 40) for tr in sp.TRACKS]
        self.tiles = [title_tile(sp, k) for k in range(sp.N + 1)] if sp.TILE_RECT else None
        self.ph = placeholder(sp, int(round(sp.CW)), int(round(sp.CH)))
        op = sp.TEXTS.get("opening", [])
        self.opening = text_block(sp.W, [[op[0], "montserrat", 92, sp.TEXT, 110]] +
                                  ([[op[1], "gensen_bold", 40, sp.ACCENT, 200]] if len(op) > 1 else []), 280) if op else None
        en = sp.TEXTS.get("end", ["謝謝收聽", "THANKS FOR LISTENING"])
        spec = [("gensen_bold", 110, (255, 255, 255), 150), ("montserrat", 48, sp.ACCENT, 268),
                ("montserrat", 32, sp.MUTED, 340)]
        self.end = text_block(sp.W, [[t, *spec[i]] for i, t in enumerate(en[:3])], 440)


# ---------------------------------------------------------------- frames
def compose(sp, A, t, f, get_frame, env):
    ref = t + sp.R0
    canvas = Image.new("RGB", (sp.W, sp.H), sp.BG)
    panels, ga, rad = state(sp, ref)
    rad = int(round(rad))
    live = {i for i, _, a in panels if a >= 1}
    if ga > 0:
        if A.tiles:
            x, y, w, h = sp.TILE_RECT
            tile = A.tiles[len(live)]
            canvas.paste(tile, (int(round(x)), int(round(y))), alpha_of(tile, ga))
        for i, tr in enumerate(sp.TRACKS[1:], 1):
            if i not in live:
                x, y, w, h = sp.target(tr)
                canvas.paste(A.ph, (int(round(x)), int(round(y))), alpha_of(A.ph, ga))
    for i, rect, alpha in panels:
        tr = sp.TRACKS[i]
        frame = get_frame(i, ref + tr["off_total"])
        if frame is None:
            continue
        x, y, w, h = rect
        xi, yi, wi, hi = int(round(x)), int(round(y)), max(2, int(round(w))), max(2, int(round(h)))
        im = frame.resize((wi, hi), Image.BICUBIC, box=crop_box(sp, tr, w, h))
        if ga > 0.5:                                 # glow ring pulses with this voice's loudness
            ef = env[i][min(f, len(env[i]) - 1)]
            ring = rmask(wi, hi, rad, ring=5).point(lambda v, a=(0.25 + 0.75 * ef) * ga: int(v * a))
            im.paste(Image.new("RGB", (wi, hi), tuple(tr["color"])), (0, 0), ring)
        m = rmask(wi, hi, rad)
        if alpha < 1:
            m = m.point(lambda v, a=alpha: int(v * a))
        canvas.paste(im, (xi, yi), m)
        pa = min(1.0, (alpha - 0.6) / 0.4) if i else ga
        if pa > 0 and ref < sp.MUSIC_END - 0.3:
            canvas.paste(A.pills[i], (xi + 18, yi + 18), alpha_of(A.pills[i], pa))
    a_end = fade(ref, sp.MUSIC_END - 0.3, sp.MUSIC_END + 0.5, 99, 100)
    if a_end > 0:
        canvas = Image.blend(canvas, Image.new("RGB", (sp.W, sp.H), sp.BG), 0.75 * a_end)
        canvas.paste(A.end, (0, sp.H // 2 - 230), alpha_of(A.end, a_end))
    if A.opening:
        a_t = fade(t, *sp.TEXTS.get("opening_time", [0.2, 0.5, 1.3, 1.7]))
        if a_t > 0:
            canvas.paste(A.opening, (0, 30), alpha_of(A.opening, a_t))
    return canvas


def reader_vf(sp, prj, tr):
    pre = HDR_TONEMAP if tr.get("hdr") else ""
    return (f"{pre}fps={sp.FPS},scale={sp.SW}:{sp.SH}:force_original_aspect_ratio=increase,"
            f"crop={sp.SW}:{sp.SH}")


def grab(sp, prj, tr, own):
    raw = subprocess.check_output([ffmpeg_bin(), "-v", "error", "-ss", f"{max(0.0, own):.4f}", "-i", str(prj.src(tr)),
                                   "-frames:v", "1", "-vf", reader_vf(sp, prj, tr), "-f", "rawvideo",
                                   "-pix_fmt", "rgb24", "-"])
    if len(raw) < sp.SW * sp.SH * 3:
        return None
    return Image.frombuffer("RGB", (sp.SW, sp.SH), raw[: sp.SW * sp.SH * 3], "raw", "RGB", 0, 1)


def stills(prj, times):
    """Exact final-look PNGs at the given VIDEO times (no audio render, no loudnorm)."""
    sp = Spec(prj)
    A = Assets(sp)
    _, env = build_mix(prj, sp)
    out = prj.renders / "frames"
    out.mkdir(exist_ok=True)
    paths = []
    for t in times:
        f = int(round(t * sp.FPS))
        im = compose(sp, A, t, f, lambda i, own: grab(sp, prj, sp.TRACKS[i], own), env)
        p = out / f"frame_{t:07.2f}.png"
        im.save(p)
        paths.append(p)
        print("wrote", p)
    return paths


def render(prj, draft=False):
    sp = Spec(prj)
    out = prj.renders / (prj.cfg.get("output") or f"{prj.dir.name}.mp4")
    if draft:
        out = out.with_name(out.stem + "_draft.mp4")
    mix, env = build_mix(prj, sp)
    wav = master(prj, sp, mix)
    A = Assets(sp)
    readers, frames = [None] * sp.N, [None] * sp.N
    nfr = int(sp.TOTAL * sp.FPS)
    fsz = sp.SW * sp.SH * 3

    def get_frame(i, own):
        tr = sp.TRACKS[i]
        if readers[i] is None:                       # one decoder per take, opened at its first visible frame
            readers[i] = subprocess.Popen(
                [ffmpeg_bin(), "-v", "error", "-ss", f"{max(0.0, own):.4f}", "-i", str(prj.src(tr)),
                 "-vf", reader_vf(sp, prj, tr), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                stdout=subprocess.PIPE, bufsize=fsz)
        buf = readers[i].stdout.read(fsz)
        if len(buf) == fsz:
            frames[i] = Image.frombuffer("RGB", (sp.SW, sp.SH), buf, "raw", "RGB", 0, 1)
        return frames[i]                             # take ended -> hold its last frame

    enc = subprocess.Popen([ffmpeg_bin(), "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                            "-s", f"{sp.W}x{sp.H}", "-r", str(sp.FPS), "-i", "-", "-i", str(wav),
                            "-c:v", "libx264", "-preset", "veryfast" if draft else "medium",
                            "-crf", "26" if draft else "19", "-pix_fmt", "yuv420p",
                            "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(out)],
                           stdin=subprocess.PIPE)
    for f in range(nfr):
        enc.stdin.write(compose(sp, A, f / sp.FPS, f, get_frame, env).tobytes())
        if f % 150 == 0:
            print(f"  frame {f}/{nfr}", flush=True)
    enc.stdin.close()
    enc.wait()
    for r in readers:
        if r:
            r.kill()
    print("wrote", out)
    return out

