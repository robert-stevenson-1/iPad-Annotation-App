# AGENTS.md

ML dataset annotator for iPad + Apple Pencil (FastAPI backend, Vite + Konva + vanilla TS frontend, no framework). Organised into **projects**: each project owns its images, annotations, classes and exports. Routes are `/p/<slug>` (dashboard) and `/p/<slug>/annotate` (canvas). Annotates microscopy image tiles with boxes + freehand masks; exports COCO/YOLO via `POST /api/projects/<slug>/export`.

## Project structure

```
.
├── run.sh                     # dev wrapper: builds frontend, runs uvicorn + vite together (EXIT-trap teardown)
├── Dockerfile, docker-compose.yml
├── yolo-server/               # git submodule: standalone YOLO inference server (bbox + seg) the app proxies to
├── backend/                   # FastAPI app (Python 3.10+, uv) — serves the built frontend in prod
│   ├── pyproject.toml         # metadata + deps (uv sync)
│   ├── config.yaml            # single config source: classes seed, legacy paths, annotator, export split
│   ├── config.example.yaml    # commented template; copied to config.yaml on first boot
│   ├── app/
│   │   ├── main.py            # create_app(): lifespan, routers, /api/health, SPA catch-all → dist/
│   │   ├── config.py          # Config dataclass + load_config()
│   │   ├── db.py              # Database: raw stdlib sqlite3 (users, projects, project_members)
│   │   ├── projects.py        # Project + ProjectRegistry (bootstrap/legacy migration, one Storage per project)
│   │   ├── storage.py         # Storage: project-scoped tiles / annotations / exports / classes.json
│   │   ├── schemas.py         # pydantic models (AnnotationDocument, ImageRecord, …)
│   │   ├── deps.py            # FastAPI deps: get_registry / get_storage(request, slug)
│   │   ├── routers/           # one file per API area: projects, images, annotations, classes, progress, export, predict, segment
│   │   └── export/            # dataset pipeline: coco.py, yolo.py, raster.py (brush → COCO RLE)
│   └── tests/test_api.py      # 26 API tests, each in an isolated temp data dir (never touch real data/)
├── frontend/                  # Vite + Konva + vanilla TS SPA (no framework)
│   ├── index.html
│   ├── package.json, vite.config.ts (dev :5173 proxies /api → :8000), tsconfig.json
│   └── src/
│       ├── main.ts            # entry: styles.css + route registration
│       ├── router.ts          # hand-rolled History-API router (/, /p/:slug, /p/:slug/annotate)
│       ├── api.ts             # typed fetch wrappers (slug always first arg)
│       ├── views/             # projects.ts (list), project.ts (dashboard), annotate.ts (canvas)
│       ├── canvas/            # stage/viewport, PressureRibbon, render/serialize helpers
│       ├── tools/             # select, box, sam, brush, polygon, eraser, marquee + ToolManager
│       ├── state/             # Store, Session (autosave/undo), History
│       ├── input/pointer.ts   # pen/mouse/finger pointer router
│       └── ui/                # palette.ts, labels.ts modal
└── data/                      # gitignored user data: app.db, projects/<slug>/{tiles,annotations,exports,classes.json}
```

## Commands

Run from the package dir, not the repo root — or use `./run.sh` (repo root). **Prefer `./run.sh dev` for interactive work**: `run.sh` traps `EXIT` with `kill 0`, so killing the script tears down uvicorn + vite together — no dangling processes to hunt down. Avoid starting uvicorn/vite manually for dev; if you do, stop them by exact PID (see pkill gotcha below).

- `./run.sh` — build frontend, serve the whole app on :8000 (iPad/PWA mode)
- `./run.sh dev` — vite on :5173 (proxies `/api`) + uvicorn on :8000, hot reload; exit the script to stop both
- `yolo-server/yolo.sh start|stop|restart|status` (or `./yolo.sh` inside the submodule) — toggle the YOLO inference server on :8001 (see `yolo-server/README.md` for model env vars; log at `/tmp/yolo-server.log`)

Backend (Python 3.10+, `uv`):
- `uv sync` — install deps
- `uv run uvicorn app.main:app --host 0.0.0.0 --port 8000` — dev server
  - `--host 0.0.0.0` is required for iPad/LAN access. `config.yaml`'s `server.host/port` are NOT read by the uvicorn CLI — don't rely on them.
- `uv run pytest` or `uv run pytest tests/test_api.py -q` — tests (20 tests, isolated to a temp data dir via `create_app(config)` — never touch real `data/`)

Frontend:
- `npm install`
- `npm run dev` — Vite dev server (port 5173, proxies `/api` → localhost:8000)
- `npm run build` — `tsc && vite build` → `frontend/dist/`

Docker:
- `docker compose up -d --build` — build + run the whole app on :8000; `docker compose down` to stop (data persists in the bind-mounted `./data`).
- The container runs as **non-root uid 1000** (`USER app` + `user: "1000:1000"` in compose), so the host `./data` must be owned by uid 1000 (`mkdir -p data && sudo chown -R 1000:1000 data` once).
- The image runs the venv's `uvicorn` directly (`ENV PATH=/srv/backend/.venv/bin:$PATH`) — do NOT use `uv run` at runtime: it can try to re-sync/write the root-owned `.venv` as uid 1000 and fail.
- Backend deps are baked via `uv sync --no-dev --frozen` (dep layer cached ahead of the source copy; add `python-multipart`-style deps to `pyproject.toml` and rebuild).
- Healthcheck hits `/api/health` via stdlib urllib (slim image has no curl).

In prod the backend serves `frontend/dist/` at `/` with an index.html fallback for SPA deep links (only if the dir exists at startup). To test through the backend, build the frontend first.

## Architecture

- Two independent packages: `backend/` (uv) and `frontend/` (npm). No shared build. Backend serves the built frontend.
- `backend/config.yaml` = single config source (classes seed, legacy dataset paths, annotator, export splits). Paths resolve relative to `backend/` dir. `config.example.yaml` is the commented template — `load_config()` copies it to `config.yaml` when the latter is missing (bootstrap for fresh clones/Docker).
- **Projects**: metadata lives in SQLite `data/app.db` (`users`, `projects`, `project_members` — stdlib `sqlite3`, no ORM; `projects.yolo_url`/`projects.sam_url` hold per-project inference server URLs). Each project's data lives in `data/projects/<slug>/{tiles,annotations,exports,classes.json}`. `app/db.py` = Database (raw SQL), `app/projects.py` = Project + ProjectRegistry (caches one `Storage` per project id), `app/deps.py` = `get_registry`/`get_storage(request, slug)` FastAPI dependencies. A single implicit `local` user (id=1) stands in until real auth lands; the schema is already user-scoped.
- `app/storage.py` = **project-scoped** `Storage(cfg, root, project)`: in-memory image index + lazy `scan()` (`_scanned` flag; every public accessor calls `_ensure_scanned()`). All paths resolve under `root`; app-level settings (extensions, annotator, split, yolo variant) come from `cfg`. `ingest_uploads()` persists multipart tiles.
- **Migration**: on first boot with no projects in the DB, any legacy `data/{tiles,annotations,exports,classes.json}` is moved into a `default` project (annotations + classes.json also copied to `data/.migration-backup/`).
- Classes are runtime-editable per project: the **Labels** UI PUTs the full ordered list to `/api/projects/{slug}/classes`; `Storage.save_classes()` writes `<project>/classes.json` which **overrides** the committed `classes:` seed. Deleting an in-use class is blocked server-side (422). Export/progress read `storage.get_classes()`, never `cfg.classes` directly.
- `data/` is gitignored (user data: app.db, tiles, annotations, exports, previews, per-project classes.json).
- API: `GET|POST /api/projects`, `GET|PATCH|DELETE /api/projects/{slug}` (PATCH accepts `yolo_url` and `sam_url`), `POST /api/projects/{slug}/upload`, `GET /api/projects/{slug}/images?status=`, `POST /api/projects/{slug}/images/scan`, `POST /api/projects/{slug}/images/delete` (batch `{"image_ids":[...]}` — removes tile + annotation doc + preview), `GET /api/projects/{slug}/images/{id}/file`, `GET|PUT|DELETE /api/projects/{slug}/annotations/{id}`, `GET|PUT /api/projects/{slug}/classes`, `GET /api/projects/{slug}/progress`, `POST /api/projects/{slug}/export`, `GET /api/projects/{slug}/export/download` (serves the whole COCO+YOLO dataset as `<slug>-dataset.zip`; also persists it in `exports/`), `POST /api/projects/{slug}/predict/{image_id}` (proxies the tile to the project's `yolo_url` server, maps model class names → project class ids by case-insensitive name, returns `{boxes, masks, unmapped}` — unmapped classes are skipped), `POST /api/projects/{slug}/segment/{image_id}` (prompted SAM segmentation — takes `{class_id, box?, points?, point_labels?, model?}`, proxies to `sam_url`, attaches `class_id` to every returned mask; `model` falls back to the project's saved `sam_model`), `GET /api/projects/{slug}/segment/models` + `POST /api/projects/{slug}/segment/models/load` (proxy the SAM server's model list/warm-load).
- **YOLO predict flow**: the annotate view's **AI** modal stores `yolo_url` per project (`PATCH`); **Predict** first auto-saves the URL field if it changed, then `POST /predict/{image_id}`. `app/routers/predict.py` forwards the raw tile bytes (multipart) to `<yolo_url>/predict` via **stdlib urllib** (no HTTP client dep); `http://` is auto-prepended if the saved URL lacks a scheme (users type `127.0.0.1:8001` bare). Errors: 409 if no URL configured, 502 if the server is unreachable/errors. The response is id-less `{boxes, masks, unmapped}`; the frontend assigns ids and merges them into the session doc as normal annotations (user reviews/edits/deletes; autosave persists). Class names must match project classes by name or they land in `unmapped`.
- **SAM segment flow** (prototype): the same **AI** modal stores `sam_url` + a per-project `sam_model` (one of `tiny`/`small`/`base-plus`/`large`); the **SAM (S)** tool draws a box in image coords and calls `POST /segment/{image_id}` with `{class_id, box, model?}`. `app/routers/segment.py` validates the prompt + class, forwards the tile + JSON prompt fields (multipart) to `<sam_url>/segment`, and attaches the selected `class_id` to every returned mask (server masks are class-less — SAM has no concept of project classes); `model` falls back to the project's saved `sam_model`. The modal also proxies `GET /segment/models` (list) and `POST /segment/models/load` (warm) to the SAM server so a model can be loaded before drawing. The `sam-server` sibling repo returns `{width, height, masks:[{score, points:[...]}]}` in image pixels; the app merges them like YOLO predictions. `SamBoxTool` (`frontend/src/tools/sam.ts`) guards with `busy` so a second box can't fire while one is in flight; masks are imported as polygons via the normal session begin/end.
- Per-image doc: `{image_id, width, height, annotator, status, updated, boxes:[{id,class_id,x,y,w,h}], masks:[{id,class_id,type:'brush'|'polygon',points:[[x,y,pressure]...]}]}`. All coords in image pixels.
- Frontend is a **SPA with a hand-rolled History-API router** (`src/router.ts`): `startRouter(#view, routes)` matches `location.pathname` regexes and calls `view.mount(container, params)`; `mount` may return a cleanup run before the next view. Routes: `/` → `views/projects.ts`, `/p/:slug` → `views/project.ts`, `/p/:slug/annotate` → `views/annotate.ts`. `main.ts` imports `styles.css` and registers the routes. `navigate(path)` does `pushState` + render. Deep links work because the backend falls back to `index.html` for non-API paths.
- Frontend keeps ALL geometry in image-pixel coords inside a `viewportGroup` (zoom = group scale, pan = group position). `viewport.toImage(x,y)` converts stage→image coords.
- Layer hierarchy: `Layer → viewportGroup → [tileImage, annotations → [boxesGroup, masksGroup], ui]`. `ui` holds in-progress previews and the Konva Transformer.
- `Session` is ONE instance per loaded image (created per annotate-view mount, carries the project `slug` for autosave); tools hold the same instance. `begin()` snapshots doc via `structuredClone`; `end()` marks dirty + debounced auto-save (2s). Undo/redo re-renders all nodes from the snapshot.
- Views are self-contained: annotate/labels/palette DOM lookups go through the view `container` (palette.ts / labels.ts take a `root` arg), never `document.getElementById`, because several views share ids like `#labels`, `#list`, `#stats`. The annotate view tears down the Konva stage + keydown handler on unmount.

## Gotchas (all hit in real testing)

- The pointer router treats `mouse` as pen for desktop testing — handle `mouse` in ALL of `penStart`/`penMove`/`penEnd`, not just `pen`. Missing one silently breaks desktop drawing. Desktop nav lives in the annotate view, not the router: a `wheel` listener on `#stage-container` (passive:false, always `preventDefault` — this also swallows the browser's `ctrl+wheel`/trackpad-pinch page-zoom) zooms around the cursor via `viewport.zoomAround(...)`, and **Space+drag** pans via `viewport.panBy()` — the `penStart`/`penMove`/`penEnd` handlers check a `spaceDown` flag and call `panBy` instead of the active tool. Space was free (not a tool/class hotkey).
- The tile `Konva.Image` must be `listening: false` AND `moveToBottom()`, or it both covers the annotations visually and blocks hit detection on them.
- On the custom `PressureRibbon` shape, never call `_sceneFunc()`/`getContext()`/`drawHitFromCache()` manually before it's added to a layer — throws `getLayer() is null`. Just update `_points` and call `this.getLayer()?.batchDraw()`.
- `SelectTool` hit-test checks `shape.getParent() === ctx.boxesGroup` or `ctx.masksGroup` (NOT `ctx.annotations` — that's the boxes+masks parent). It probes ±12px then falls back to the nearest annotation bbox within 20px (thin boxes are selectable by tapping near them). Single boxes get the Transformer; single masks get a dashed outline; multi-select (from `MarqueeTool`) moves as a group via node drag.
- Re-renders (`renderBoxes`/`renderMasks`) destroy and recreate nodes, so mask nodes lose `draggable` — `wireBox`/`wireMask` set `draggable(this._active)`, and `SelectTool.restore()` re-finds the selection by id after `onSessionChange`. `SelectTool` tracks selection in `selectedIds` (Set), not the Transformer.
- Mask drag moves the Konva node; on dragend it must read `node.x()/node.y()`, reset the node to 0,0, and shift the stored points (`shiftMask`) — geometry lives in the points array, not node position. Group drags (`MarqueeTool`) reuse `shiftGroup`/`commitGroup` so boxes sync and masks bake offsets.
- `MarqueeTool` won't start a marquee when the pointer lands on an already-selected annotation — that's how you drag a group to move it. It must call `SelectTool.enableDragging()/disableDragging()` in onActivate/onDeactivate (node draggable state lives on SelectTool).
- The marquee preview `Konva.Rect` lives in the `ui` group (inside the scaled viewport group), so it must be positioned in IMAGE coords (`toImage`), not stage coords, or it drifts from the pointer under zoom.
- `BoxTool`/`BrushTool`/`PolygonTool` must `moveTo()` committed nodes into `boxesGroup`/`masksGroup` — NOT `ctx.annotations` (that's the boxes+masks parent). A node orphaned directly in `annotations` is invisible to `SelectTool` and survives `renderBoxes` as a ghost. `renderBoxes`/`renderMasks` call `clearOrphans(ctx)` as a safety net.
- Service worker: never cache `sw.js`; navigation requests are network-first; bump the `CACHE` version string on deploys. A SW that serves its own cached copy can never be updated. The backend serves `sw.js` with `Cache-Control: no-cache` (`main.py` spa catch-all) — without it the browser's own HTTP cache can feed stale bytes to the SW update check and a new SW never ships. The tile regex must match the new path: `/^\/api\/projects\/[^/]+\/images\/[^/]+\/file$/`.
- Ghost-image bug: tiles are `network-first` (NOT cache-first) because `image_id` = filename stem — a same-name re-upload reuses the tile URL, and cache-first served the pre-deletion bytes forever. `/file` responds `max-age=0, must-revalidate` + an mtime-based ETag; never restore `immutable`.
- Files added/removed **directly in `tiles/`** (folder edits, not the UI) are picked up automatically: `Storage._ensure_scanned()` re-scans when the tiles dir's `(mtime, size)` signature changes — no restart or Scan button needed. Ceiling: in-place byte edits of an existing file don't change the dir signature (rare; per-file stat if it ever matters).
- Prod SPA deep links: the backend serves `frontend/dist` via a catch-all `/{path:path}` route that returns real files or falls back to `index.html` (NOT a `StaticFiles` mount — `StaticFiles(html=True)` 404s on `/p/<slug>/annotate`). Guard path traversal: only serve files under `dist.resolve()`.
- Every view that mutates DOM must scope lookups to its own `container` (`root.querySelector('#x')`), never `document.getElementById` — several views share ids (`#labels`, `#stats`, `#list`, `#settings`). The annotate view's `createStage` now returns `{stage, destroy}` so unmount removes the window resize listener too; the keydown handler is added on mount and removed on unmount.
- `Session` now takes `(slug, image, existing)`; `api.*` calls all take `slug` first. `api.imageFileUrl(slug, id)`.
- `initLabelsModal(root, store, slug, onSaved)` — initialize ONCE per view (it attaches listeners to the modal buttons); a per-refresh re-init double-fires saves. Update `store.classes` then reuse the same instance.
- `pkill -f uvicorn` can hang the shell (matches its own invocation). Stop dev servers by killing the `run.sh` parent (EXIT trap kills the group), or `kill <exact-pid>`; run.sh PIDs show in `pgrep -af "run.sh|vite|uvicorn"`.
- Frontend TS is strict (`noUnusedLocals`/`noUnusedParameters`). Prefix unused params with `_` (e.g. `penMove(_p: Pt, coalesced...)`).
- `app/export/` holds the export pipeline: `raster.py` (ribbon outline → binary mask → COCO RLE, mirrors `PressureRibbon._sceneFunc`), `coco.py`, `yolo.py`. Triggered by `POST /api/projects/{slug}/export`, writes to `data/projects/<slug>/exports/{coco,yolo}/`; exports copy each tile **verbatim** (original filename, no PNG conversion) and COCO's `file_name` reflects that.
- Migration: `ProjectRegistry.bootstrap()` runs once per DB (no projects yet) and `shutil.move`s the legacy `data/{tiles,annotations,exports,classes.json}` into `projects/default/`. It must NOT pre-create the target dirs first or `shutil.move` nests `tiles/tiles/`. Annotations + classes.json get a copy in `data/.migration-backup/`.
- `storage.py` must NOT import `projects.py` at runtime (circular) — the `Project` type on the dataclass is a string annotation under `from __future__ import annotations`.
- Polygon vertex handles live in `selectTool.handlesGroup` (a `Konva.Group` in the `ui` group, image coords; radius `8/scale` so they stay screen-sized). Handles are rebuilt only when the selected mask id OR its Konva node changes, never on every `refresh()` — otherwise `penStart` (which re-picks and re-refreshes) would destroy the handle mid-drag. Rebuild via `selectTool.rebuildHandles()`, wired to `viewport.onZoom` (pinch while editing). `beforeTouch` must accept `shape.getParent() === selectTool.handlesGroup` or iPad finger-drags on handles pan the view instead. Insert a vertex: drag a midpoint handle. Delete: tap a white vertex to select it (it turns red; `selectTool.selectedVertex` + `vertexCircles` map, `onVertexSelect` callback drives the **Rm Vertex** toolbar button), then tap it again, press **Rm Vertex**, or press ⌫ (all go through `removeSelectedVertex()`, ≥3 points kept; `hasSelectedVertex` lets the ⌫ key fall back to deleting the annotation). Konva's native `click` fires on the vertex handle only when no real drag happened, so vertex-dragging and select don't collide.
- `git submodule add` of a LOCAL repo fails with "transport 'file' not allowed" — use `git -c protocol.file.allow=always submodule add /path yolo-server`. `.gitmodules` records the absolute path; repoint the URL once the submodule gets a remote. **The add CLONES the source repo**: `../yolo-server` and `yolo-server/` (the submodule checkout) are two SEPARATE git repos — a commit in one is invisible in the other. Keep the same change committed in BOTH trees (then bump the gitlink with `git add yolo-server`), or the two will silently diverge.

## Milestones

M1–M5 done (skeleton/PWA, box tool, brush+eraser, polygon tool + COCO/YOLO export, progress dashboard + docker-compose). M6 iPad polish. M7 multi-project (project workspaces, upload, SPA router, user-scoped schema scaffolding for future multi-user auth). v1.2.1 polygon vertex editing (drag / insert / delete). v1.3 YOLO predict (yolo-server submodule + per-project URL + prediction import as annotations). v1.4 SAM2/SAM2.1 segment (sam-server sibling repo + per-project `sam_url` + `POST /segment/{image_id}` + SAM box tool importing prompt-driven masks). v1.5 desktop zoom/pan (scroll-wheel zoom at the cursor + Space+drag pan).

## Labels modal (`frontend/src/ui/labels.ts`)

- Reorder is pointer-events based on a `⋮⋮` grip (`setPointerCapture`, midpoints math) — NOT HTML5 drag-and-drop, which doesn't work on iPad touch. Grip needs `touch-action: none` or dragging scrolls the page instead.
- Rows are rebuilt on every move during a drag; the drag logic re-queries `.label-row` nodes each `pointermove`, so it stays correct after DOM swaps.
- Color is `<input type="color">`; reading a test's set value requires dispatching an `input` event (setting `.value` alone doesn't update the model).
- `renderPalette`/palette buttons show `c.name` from `store.classes`; after a Labels save, `onSaved` in `annotate.ts`/`project.ts` re-renders the palette, calls `onSessionChange()` to repaint annotations in the new colors, and falls back the active class if it was removed.
- `npm run build` catches typing errors in the modal (strict `noUnusedLocals`).
