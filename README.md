# PCN Annotator

Self-hosted web app for annotating microscopy image tiles (potato cyst nematode detection) with an iPad + Apple Pencil. Draws bounding boxes and freehand masks; runs over your LAN, installed as a PWA — no App Store, no cloud.

Current state: **boxes + freehand brush masks + polygons, undo/redo, auto-save, COCO/YOLOv8-seg export, progress dashboard**. Runs via `uv`/`npm` or docker-compose.

## Quick start

One script handles everything:

```bash
./run.sh        # build frontend, serve app on :8000 (iPad/PWA mode)
./run.sh dev    # hot-reload: vite on :5173 (proxies /api) + backend on :8000
```

`./run.sh` syncs backend deps (`uv`), installs frontend deps, builds the frontend, and serves the whole app on `http://localhost:8000` — open that (or `http://<workstation-ip>:8000` on the iPad) and annotate.

For active development use `./run.sh dev` and open http://localhost:5173; Vite hot-reloads on save while the backend still runs on :8000.

For the iPad over LAN the backend must listen on `0.0.0.0` — both script modes already pass `--host 0.0.0.0`. The `server.host` value in `config.yaml` is not read by the uvicorn CLI.

### Without the script

```bash
# Backend (from backend/)
uv sync
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000

# Frontend dev server (from frontend/)
npm install
npm run dev
```

## Adding images (scan-only)

There is no upload UI. Put tile files (`.png`, `.jpg`, `.tif`, …) directly into `data/tiles/`, then either:

- restart the backend, or
- `curl -X POST localhost:8000/api/images/scan`

Tiles are served with immutable cache headers; non-browser formats (e.g. `.tif`) are auto-converted to PNG previews.

## Annotating

Open the Queue panel to pick a tile. Pen/mouse = annotate, finger = pan/pinch.

| Tool | Hotkey | Use |
|------|--------|-----|
| Select | `V` | tap a box to select; drag body to move, drag handles to resize; `Delete`/`Backspace` removes it |
| Box | `B` | drag corner-to-corner |
| Brush | `D` | pressure-sensitive freehand stroke |
| Eraser | `E` | scrub to remove points from brush strokes |
| Polygon | `P` | tap vertices, double-tap (or tap near the first vertex) to close |
| Class palette | `1` `2` `3` | pick active class; with a box selected it re-classes that box |

`⌘Z` undo, `⌘⇧Z` redo, `⌘S` force save, `Esc` cancels an in-progress polygon. Changes auto-save ~2s after you stop editing — the status bar shows `unsaved` / `saving…` / `saved`.

## Exporting

Hit **Export** (or `POST /api/export`) after annotating. Writes to `data/exports/`:

- `coco/annotations.json` — boxes as bbox, polygons as segmentation, brush strokes as RLE; tiles copied to `coco/images/`.
- `yolo/` — per-tile labels in `yolo/labels/<image>.txt` (YOLOv8-seg normalized polygons), `classes.txt`, and a `data.yaml` (train/val split from `config.yaml`), tiles in `yolo/images/`.

Everything is server-side: annotations live in `data/annotations/<image_id>.json`. Refreshing or switching devices loses nothing.

## Serving the built app through the backend (prod/PWA)

```bash
# from frontend/
npm run build
# restart backend; it mounts frontend/dist at /
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

On the iPad, open `http://<workstation-ip>:8000` in Safari → Share → *Add to Home Screen* to install as a standalone PWA. The service worker caches the shell and lets the last-viewed tile work offline.

## Configuration

`backend/config.yaml` — classes (id, name, color, hotkey), dataset paths, annotator name, export split. Paths resolve relative to the file's directory.

## API

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/images?status=pending\|annotated\|skipped` | image queue |
| POST | `/api/images/scan` | re-scan `data/tiles` |
| GET | `/api/images/{id}/file` | tile image (or PNG preview) |
| GET | `/api/annotations/{id}` | annotation doc (404 if none) |
| PUT | `/api/annotations/{id}` | save annotation doc |
| DELETE | `/api/annotations/{id}` | clear annotations |
| GET | `/api/classes` | class labels from config |
| GET | `/api/progress` | pending/annotated/skipped counts |
| POST | `/api/export` | write COCO + YOLO exports to `data/exports/` |

## Project layout

```
run.sh       one-command build+serve (see Quick start) or `./run.sh dev`
backend/     FastAPI app (uv) — app/{main,config,storage,schemas}.py, app/routers/, app/export/
frontend/    Vite + Konva (npm) — src/{api,main}.ts, src/canvas/, src/input/, src/state/, src/tools/, src/ui/
data/        gitignored user data — tiles/, annotations/, exports/, previews/
```

See `AGENTS.md` for developer commands and hard-won gotchas.
