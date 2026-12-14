# ORIGINAL v1 CLI entry (full read): Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
# Later gained a `loopstation` subcommand (mvk loopstation <project> [--no-browser]); that edit is not visible.
"""mvk - MusicVideoKing CLI.   Run:  .\\mvk <command> -h"""
import argparse
import sys

from .common import Project


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(prog="mvk", description="MusicVideoKing: one-person a cappella / multi-take music videos")
    sub = ap.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("new", help="project skeleton from a folder of takes")
    s.add_argument("name"); s.add_argument("--from", dest="src", required=True)
    s.add_argument("--title", default=""); s.add_argument("--artist", default="")
    s.add_argument("--lead", help="file name of the lead take (goes first / full screen)")

    def P(name, hlp):
        p = sub.add_parser(name, help=hlp)
        p.add_argument("project")
        return p

    P("ranges", "probe + pitch range of every take (which voice part is which)").add_argument("--keys")
    P("phrases", "first sound + phrase starts per take (own/ref/video)").add_argument("--keys")
    s = P("align", "offsets inside a group by onset-flux + chroma-novelty cross-correlation")
    s.add_argument("--ref", required=True); s.add_argument("--keys")
    s.add_argument("--rad", type=float, default=0.6); s.add_argument("--write", action="store_true")
    s = P("words", "whisper word timestamps of lyric takes -> work/words.json")
    s.add_argument("--keys", required=True); s.add_argument("--lang", default="en")
    s = P("find-word", "times of one word in each take (no lyric dump)")
    s.add_argument("word"); s.add_argument("--keys")
    s = P("onset", "refine an onset near an own-time guess"); s.add_argument("key"); s.add_argument("t", type=float)
    s = P("notes", "note segments of a take in a ref-time window"); s.add_argument("key")
    s.add_argument("ref_from", type=float); s.add_argument("ref_to", type=float)
    s = P("spec", "zoomed spectrograms on a shared clock -> work/spec_*.png")
    s.add_argument("keys"); s.add_argument("t_from", type=float); s.add_argument("t_to", type=float)
    s.add_argument("--clock", choices=["ref", "video", "own"], default="ref")
    s.add_argument("--fmax", type=float, default=4000); s.add_argument("--pps", type=int, default=200)
    P("faces", "stills with coordinate rulers to set each take's face=[x,y,h]").add_argument("--at", type=float)
    P("timeline", "entries / offsets / gains table (ref + video time)")
    P("frame", "final-look PNGs at VIDEO times -> renders/frames/").add_argument("times", nargs="+", type=float)
    P("render", "render the video (2-pass loudnorm)").add_argument("--draft", action="store_true")

    a = ap.parse_args(argv)
    if a.cmd == "new":
        from .newproject import cmd_new
        return cmd_new(a.name, a.src, a.title, a.artist, a.lead)
    prj = Project(a.project)
    keys = lambda: prj.keys(getattr(a, "keys", None))
    if a.cmd in ("ranges", "phrases", "align", "words", "find-word", "onset", "notes", "timeline"):
        from . import analyze as A
        if a.cmd == "ranges":
            A.cmd_ranges(prj, keys())
        elif a.cmd == "phrases":
            A.cmd_phrases(prj, keys())
        elif a.cmd == "align":
            A.cmd_align(prj, a.ref, keys(), a.rad, a.write)
        elif a.cmd == "words":
            A.cmd_words(prj, keys(), a.lang)
        elif a.cmd == "find-word":
            A.cmd_find_word(prj, a.word, keys())
        elif a.cmd == "onset":
            A.cmd_onset(prj, a.key, a.t)
        elif a.cmd == "notes":
            A.cmd_notes(prj, a.key, a.ref_from, a.ref_to)
        elif a.cmd == "timeline":
            A.cmd_timeline(prj)
    elif a.cmd == "spec":
        from .inspect_tools import cmd_spec
        cmd_spec(prj, prj.keys(a.keys), a.t_from, a.t_to, a.clock, a.fmax, a.pps)
    elif a.cmd == "faces":
        from .inspect_tools import cmd_faces
        cmd_faces(prj, a.at)
    elif a.cmd == "frame":
        from .render import stills
        stills(prj, a.times)
    elif a.cmd == "render":
        from .render import render
        render(prj, a.draft)


if __name__ == "__main__":
    main()

