# Recovered from a console dump: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
# Chinese comments were garbled by the Windows console (mojibake) - code is intact.
# Original comments: gensen_bold = 源泉圓體 Bold (Chinese labels); huninn = jf 粉圓 (friendly Chinese); noto_sans = 思源黑體 Bold.
"""Open-source fonts only (Rule 6). Every font lives in ../fonts and is SIL OFL 1.1 (see fonts/LICENSES.md).
Never point Pillow / ffmpeg at C:\\Windows\\Fonts."""
from functools import lru_cache

from PIL import ImageFont

from .common import FONTS

FONT_FILES = {
    "montserrat": "Montserrat-ExtraBold.ttf",      # Latin titles, pills, counters
    "gensen_bold": "GenSenRounded2TW-B.otf",       # 皞??? Bold - Chinese labels
    "huninn": "jf-openhuninn-2.1.ttf",             # jf 蝎? - friendly Chinese
    "noto_sans": "NotoSansTC-Bold.otf",            # ??暺? Bold
}


def font_path(key):
    if key not in FONT_FILES:
        raise ValueError(f"font '{key}' is not in the open-source pool: {', '.join(FONT_FILES)}")
    p = FONTS / FONT_FILES[key]
    if not p.exists():
        raise FileNotFoundError(f"missing font file {p}")
    return p


@lru_cache(maxsize=256)
def load_pil_font(key, size):
    return ImageFont.truetype(str(font_path(key)), max(10, int(round(size))))
