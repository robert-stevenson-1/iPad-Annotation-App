# Image Annotator

Self-hosted web app for annotating microscopy image tiles with an iPad + Apple Pencil. Draws bounding boxes and freehand masks; runs over your LAN, installed as a PWA — no App Store, no cloud. Class labels come from `backend/config.yaml`, so it works for any ML labeling task.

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
| Select | `V` | tap to select (box or mask — thin/small ones select when you tap near them); drag a box body or mask to move, drag box handles to resize; `Delete`/`Backspace` or the Delete button removes it |
| Box Sel | `M` | drag a rectangle to select every box/mask inside it; drag one of them to move the whole group, Delete removes them all, the class palette re-classes them together |
| Box | `B` | drag corner-to-corner |
| Brush | `D` | pressure-sensitive freehand stroke |
| Polygon | `P` | tap vertices, double-tap (or tap near the first vertex) to close |
| Eraser | `E` | scrub to thin brush strokes, or delete a whole box/polygon it touches |
| Class palette | `1` `2` `3` | pick active class; with something selected it re-classes it |
| Labels | – | **Labels** header button: add, remove, rename, recolor or drag-to-reorder the class list; changes persist to `data/classes.json` |

`⌘Z` undo, `⌘⇧Z` redo, `⌘S` force save, `Esc` cancels an in-progress polygon. Changes auto-save ~2s after you stop editing — the status bar shows `saved` (green), `unsaved` (amber), or an error (red), and the **Save** button saves immediately. The **Export** header button writes COCO + YOLO to `data/exports/`.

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

`backend/config.yaml` — classes (id, name, color, hotkey), dataset paths, annotator name, export split. Paths resolve relative to the file's directory. `backend/config.example.yaml` is a fully-commented template; delete `config.yaml` and restart to bootstrap from it.

Class edits made in the **Labels** UI persist to `dataset.classes_file` (default `../data/classes.json`) and **override** the `classes:` list in `config.yaml` on startup — so the committed config stays the default/seed, and your live labels survive in the gitignored `data/` dir. Deleting a class that still has annotations is blocked (delete or re-class those first).

## API

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/images?status=pending\|annotated\|skipped` | image queue |
| POST | `/api/images/scan` | re-scan `data/tiles` |
| GET | `/api/images/{id}/file` | tile image (or PNG preview) |
| GET | `/api/annotations/{id}` | annotation doc (404 if none) |
| PUT | `/api/annotations/{id}` | save annotation doc |
| DELETE | `/api/annotations/{id}` | clear annotations |
| GET | `/api/classes` | class labels (config default, or `data/classes.json` override) |
| PUT | `/api/classes` | replace the class list (rename/recolor/reorder/add/remove); blocks deleting in-use classes |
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
