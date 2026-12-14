# PARTIAL: Recovered from the Claude Code transcript of session "Loopstation 系統規劃" (2026-12-13/14).
# Only the lines that appeared in file reads / grep output are kept, at their original line numbers;
# gaps are marked "... not recovered ...". Lines may come from slightly different moments of the session.
# ... [lines 1-87 not recovered] ...
def _state():
    projs = []
    for d in PROJECTS.iterdir() if PROJECTS.exists() else []:
        f = d / "project.json"
        if d.name.startswith((".", "_")) or not f.exists():     # "_name" = test/scratch projects, hidden
            continue
        try:
            raw = _load(d)
        except Exception:
            continue
        projs.append({"name": d.name, "title": raw.get("title", ""), "artist": raw.get("artist", ""),
                      "tracks": len(raw.get("tracks", [])), "updated": f.stat().st_mtime})
    projs.sort(key=lambda x: -x["updated"])
    s = _settings()
    return {"projects": projs,
            "templates": {"layouts": schema.list_templates("layouts"), "mix": schema.list_templates("mix")},
            "constants": schema.defaults()["constants"], "voices": schema.defaults()["voices"],
            "last": s["last"], "latency_ms": s["latency_ms"]}


# ---------------------------------------------------------------- mutations
def _slug(title):
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "", title or "").strip().strip(".")
    return re.sub(r"\s+", "_", s) or "untitled"


def _create(body):
# ... [lines 115-244 not recovered] ...
        if parts[:1] == ["projects"] and method == "POST":
            return _create(req.json())
        if parts[:1] == ["job"] and n == 2 and method == "GET":
            j = jobs.get(parts[1])
            if j is None:
                raise ApiError(404, "no such job")
            return j
        if parts[:1] == ["project"] and n >= 2:
            p, sub = parts[1], parts[2] if n > 2 else ""
            if sub == "" and method == "GET":
                return _view(p, _pdir(p))
            if sub == "" and method == "PUT":
                return _put(p, req.json())
# ... [rest of file not recovered] ...
