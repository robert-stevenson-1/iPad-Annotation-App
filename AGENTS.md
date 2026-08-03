# AGENTS.md

ML dataset annotator for iPad + Apple Pencil (FastAPI backend, Vite + Konva + vanilla TS frontend, no framework). Annotates microscopy image tiles with boxes + freehand masks; exports COCO/YOLO (export pipeline not yet built — see Milestones).

## Commands

Run from the package dir, not the repo root — or use `./run.sh` (repo root):

- `./run.sh` — build frontend, serve the whole app on :8000 (iPad/PWA mode)
- `./run.sh dev` — vite on :5173 (proxies `/api`) + uvicorn on :8000, hot reload

Backend (Python 3.10+, `uv`):
- `uv sync` — install deps
- `uv run uvicorn app.main:app --host 0.0.0.0 --port 8000` — dev server
  - `--host 0.0.0.0` is required for iPad/LAN access. `config.yaml`'s `server.host/port` are NOT read by the uvicorn CLI — don't rely on them.
- `uv run pytest` or `uv run pytest tests/test_api.py -q` — tests

Frontend:
- `npm install`
- `npm run dev` — Vite dev server (port 5173, proxies `/api` → localhost:8000)
- `npm run build` — `tsc && vite build` → `frontend/dist/`

Data is scan-only: drop tile files into `data/tiles/`, then restart the backend or `curl -X POST localhost:8000/api/images/scan`. No upload UI.

In prod the backend mounts `frontend/dist` at `/` (only if the dir exists at startup). To test through the backend, build the frontend first.

## Architecture

- Two independent packages: `backend/` (uv) and `frontend/` (npm). No shared build. Backend serves the built frontend.
- `backend/config.yaml` = single config source (classes, dataset paths, export splits). Paths resolve relative to `backend/` dir; defaults point at `../data/...`. `config.example.yaml` is the commented template — `load_config()` copies it to `config.yaml` when the latter is missing (bootstrap for fresh clones/Docker).
- Classes are runtime-editable: the **Labels** UI (`frontend/src/ui/labels.ts`) PUTs the full ordered list to `/api/classes`; `Storage.save_classes()` writes `cfg.classes_file` (`data/classes.json`) which **overrides** the committed `classes:` on startup (`Storage.get_classes()`). Deleting an in-use class is blocked server-side (422). Export/progress read `storage.get_classes()`, never `cfg.classes` directly.
- `data/` is gitignored (user data: tiles, annotations, exports, previews, classes.json).
- API: `GET /api/images?status=`, `POST /api/images/scan`, `GET /api/images/{id}/file`, `GET|PUT|DELETE /api/annotations/{id}`, `GET|PUT /api/classes`, `GET /api/progress`, `POST /api/export`.
- Per-image doc: `{image_id, width, height, annotator, status, updated, boxes:[{id,class_id,x,y,w,h}], masks:[{id,class_id,type:'brush'|'polygon',points:[[x,y,pressure]...]}]}`. All coords in image pixels.
- Frontend keeps ALL geometry in image-pixel coords inside a `viewportGroup` (zoom = group scale, pan = group position). `viewport.toImage(x,y)` converts stage→image coords.
- Layer hierarchy: `Layer → viewportGroup → [tileImage, annotations → [boxesGroup, masksGroup], ui]`. `ui` holds in-progress previews and the Konva Transformer.
- `Session` is ONE instance re-loaded per image via `session.load(image, doc)`; tools hold the same instance. `begin()` snapshots doc via `structuredClone`; `end()` marks dirty + debounced auto-save (2s). Undo/redo re-renders all nodes from the snapshot.

## Gotchas (all hit in real testing)

- The pointer router treats `mouse` as pen for desktop testing — handle `mouse` in ALL of `penStart`/`penMove`/`penEnd`, not just `pen`. Missing one silently breaks desktop drawing.
- The tile `Konva.Image` must be `listening: false` AND `moveToBottom()`, or it both covers the annotations visually and blocks hit detection on them.
- On the custom `PressureRibbon` shape, never call `_sceneFunc()`/`getContext()`/`drawHitFromCache()` manually before it's added to a layer — throws `getLayer() is null`. Just update `_points` and call `this.getLayer()?.batchDraw()`.
- `SelectTool` hit-test checks `shape.getParent() === ctx.boxesGroup` or `ctx.masksGroup` (NOT `ctx.annotations` — that's the boxes+masks parent). It probes ±12px then falls back to the nearest annotation bbox within 20px (thin boxes are selectable by tapping near them). Single boxes get the Transformer; single masks get a dashed outline; multi-select (from `MarqueeTool`) moves as a group via node drag.
- Re-renders (`renderBoxes`/`renderMasks`) destroy and recreate nodes, so mask nodes lose `draggable` — `wireBox`/`wireMask` set `draggable(this._active)`, and `SelectTool.restore()` re-finds the selection by id after `onSessionChange`. `SelectTool` tracks selection in `selectedIds` (Set), not the Transformer.
- Mask drag moves the Konva node; on dragend it must read `node.x()/node.y()`, reset the node to 0,0, and shift the stored points (`shiftMask`) — geometry lives in the points array, not node position. Group drags (`MarqueeTool`) reuse `shiftGroup`/`commitGroup` so boxes sync and masks bake offsets.
- `MarqueeTool` won't start a marquee when the pointer lands on an already-selected annotation — that's how you drag a group to move it. It must call `SelectTool.enableDragging()/disableDragging()` in onActivate/onDeactivate (node draggable state lives on SelectTool).
- The marquee preview `Konva.Rect` lives in the `ui` group (inside the scaled viewport group), so it must be positioned in IMAGE coords (`toImage`), not stage coords, or it drifts from the pointer under zoom.
- `BoxTool`/`BrushTool`/`PolygonTool` must `moveTo()` committed nodes into `boxesGroup`/`masksGroup` — NOT `ctx.annotations` (that's the boxes+masks parent). A node orphaned directly in `annotations` is invisible to `SelectTool` and survives `renderBoxes` as a ghost. `renderBoxes`/`renderMasks` call `clearOrphans(ctx)` as a safety net.
- Service worker: never cache `sw.js`; navigation requests are network-first; bump the `CACHE` version string on deploys. A SW that serves its own cached copy can never be updated.
- Frontend TS is strict (`noUnusedLocals`/`noUnusedParameters`). Prefix unused params with `_` (e.g. `penMove(_p: Pt, coalesced...)`).
- `app/export/` holds the export pipeline: `raster.py` (ribbon outline → binary mask → COCO RLE, mirrors `PressureRibbon._sceneFunc`), `coco.py`, `yolo.py`. Triggered by `POST /api/export`, writes to `data/exports/{coco,yolo}/`.

## Milestones

M1–M5 done (skeleton/PWA, box tool, brush+eraser, polygon tool + COCO/YOLO export, progress dashboard + docker-compose). M6 iPad polish.
