# PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
# Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
# gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
# ... [lines 1-24 not recovered] ...
        ".otf": "font/otf", ".ttf": "font/ttf", ".html": "text/html; charset=utf-8", ".ico": "image/x-icon"}
FACES = {"Montserrat": "montserrat", "GenSen": "gensen_bold", "Huninn": "huninn", "NotoTC": "noto_sans"}
KINDS = {"media": lambda pd: media.media_dir(pd), "proxy": media.proxy_dir, "renders": lambda pd: pd / "renders"}


def tokens_css():
    ui = schema.defaults()["ui"]
    css = ":root{" + ";".join(f"--{k}:{v}" for k, v in ui.items() if not k.startswith("_")) + "}\n"
    for fam, key in FACES.items():
        f = FONT_FILES[key]
        fmt = "opentype" if f.endswith(".otf") else "truetype"
        css += (f"@font-face{{font-family:'{fam}';src:url('/fonts/{quote(f)}') format('{fmt}');"
                f"font-weight:100 900;font-display:swap}}\n")
    return css.encode("utf-8")


def _safe(base, rel):
    """base/rel if it is an existing file inside base, else None (blocks .. and absolute escapes)."""
    if "\x00" in rel:
        return None
# ... [rest of file not recovered] ...
