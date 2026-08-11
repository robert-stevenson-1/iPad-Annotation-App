import Konva from 'konva'
import { AnnotationDoc, ClassDef, ImageRecord, api } from '../api'
import { CanvasCtx } from '../canvas/context'
import { renderBoxes, renderMasks } from '../canvas/serialize'
import { createStage } from '../canvas/stage'
import { Viewport } from '../canvas/viewport'
import { PointerRouter } from '../input/pointer'
import { Session } from '../state/session'
import { Store } from '../state/store'
import { BrushTool } from '../tools/brush'
import { BoxTool } from '../tools/box'
import { EraserTool } from '../tools/eraser'
import { MarqueeTool } from '../tools/marquee'
import { PolygonTool } from '../tools/polygon'
import { SamBoxTool } from '../tools/sam'
import { SelectTool } from '../tools/select'
import { ToolManager } from '../tools/tool'
import { navigate, RouteParams, View } from '../router'
import { highlightActive, renderPalette } from '../ui/palette'
import { initLabelsModal } from '../ui/labels'

const ANNOTATE_HTML = `
<div class="view-shell">
  <header>
    <button class="back" id="projects-btn" title="Back to projects">← Projects</button>
    <h1 id="project-title"></h1>
    <button id="prev-img" title="Previous image (←)">←</button>
    <button id="next-img" title="Next image (→)">→</button>
    <button id="save-btn">Save</button>
    <button id="list-btn">Queue</button>
    <button id="stats-btn">Stats</button>
    <button id="scan-btn">Scan</button>
    <button id="export-btn">Export</button>
    <button id="download-btn">Download</button>
    <button id="ai-btn" title="YOLO predictions">AI</button>
    <button id="labels-btn">Labels</button>
    <button id="help-btn">Help</button>
  </header>
  <nav class="toolbar">
    <div id="palette"></div>
    <span class="spacer"></span>
    <button id="btn-select" title="Select (V)" class="tool-btn">Select</button>
    <button id="btn-marquee" title="Box select (M)" class="tool-btn">Box Sel</button>
    <button id="btn-box" title="Box (B)" class="tool-btn active">Box</button>
    <button id="btn-sam" title="SAM box (draw a box to segment with the active class)" class="tool-btn">SAM</button>
    <button id="btn-brush" title="Brush (D)" class="tool-btn">Brush</button>
    <button id="btn-polygon" title="Polygon (P)" class="tool-btn">Polygon</button>
    <button id="btn-eraser" title="Eraser (E)" class="tool-btn">Eraser</button>
    <button id="btn-delete" title="Delete selection (⌫)" class="tool-btn">Delete</button>
    <button id="btn-remove-vertex" title="Remove the selected polygon vertex" class="tool-btn" disabled>Rm Vertex</button>
    <button id="undo" title="Undo (⌘Z)">↺</button>
    <button id="redo" title="Redo (⌘⇧Z)">↻</button>
    <button id="preview-btn" title="Prev/Next previews" class="tool-btn">Preview</button>
    <button id="ann-btn" title="Show annotations in previews" class="tool-btn" hidden>Ann</button>
    <input type="range" id="preview-size" min="64" max="256" step="8" title="Preview size" hidden>
    <span id="status">idle</span>
  </nav>
  <main>
    <div id="stage-container"></div>
    <div id="prev-thumb" class="preview-thumb"><img alt="previous image" draggable="false"></div>
    <div id="next-thumb" class="preview-thumb"><img alt="next image" draggable="false"></div>
    <div id="list">
      <div id="list-sort">
        <select id="list-sort-by" title="Sort queue">
          <option value="name">Name</option>
          <option value="modified">Modified</option>
        </select>
        <button id="list-sort-order" title="Toggle sort direction">↑</button>
        <span class="count" id="list-count"></span>
      </div>
      <div id="list-rows"></div>
    </div>
    <div id="stats"></div>
    <div id="labels" class="modal">
      <button class="close" id="labels-close">✕</button>
      <h2>Labels</h2>
      <div id="labels-list"></div>
      <div class="actions">
        <button id="labels-add">+ Add label</button>
        <span class="spacer"></span>
        <button id="labels-cancel">Cancel</button>
        <button id="labels-save">Save</button>
      </div>
      <div id="labels-error" class="modal-error"></div>
    </div>
    <div id="ai" class="modal">
      <button class="close" id="ai-close">✕</button>
      <h2>AI Servers</h2>
      <label for="ai-url">YOLO server URL</label>
      <input type="text" id="ai-url" placeholder="http://192.168.1.5:8001" spellcheck="false" autocomplete="off">
      <div class="actions">
        <button id="ai-save">Save URL</button>
        <span class="spacer"></span>
        <button id="ai-predict" class="primary">Predict</button>
      </div>
      <div id="ai-status" class="modal-error"></div>
      <label for="sam-url">SAM server URL</label>
      <input type="text" id="sam-url" placeholder="http://192.168.1.5:8002" spellcheck="false" autocomplete="off">
      <div class="actions">
        <button id="sam-save">Save URL</button>
      </div>
      <div id="sam-status" class="modal-error"></div>
      <label for="sam-model">SAM model</label>
      <div class="actions">
        <select id="sam-model"></select>
        <span class="spacer"></span>
        <button id="sam-load">Load model</button>
      </div>
      <div id="sam-model-status" class="modal-error"></div>
      <p class="hint">Draw a box with the SAM tool to segment an object into the active class.</p>
    </div>
    <div id="help">
      <button class="close" id="help-close">✕</button>
      <h2>Help</h2>
      <h3>Gestures</h3>
      <div class="row"><span class="k">Pencil / mouse</span> annotate with the active tool</div>
      <div class="row"><span class="k">Finger drag</span> pan the image</div>
      <div class="row"><span class="k">Finger pinch</span> zoom</div>
      <div class="row"><span class="k">Finger tap</span> select an annotation (Select tool)</div>
      <div class="row"><span class="k">Scroll wheel / pinch</span> zoom on desktop</div>
      <div class="row"><span class="k">Space + drag</span> pan on desktop</div>
      <h3>Tools</h3>
      <div class="row"><span class="k">Select (V)</span> pick, move, resize or delete annotations; drag a box body or mask to move it</div>
      <div class="row"><span class="k">Select (V)</span> on a polygon: drag a white dot to move a vertex, drag a black dot on an edge to add one, tap a white dot then press <b>Rm Vertex</b> (or tap it again) to remove it</div>
      <div class="row"><span class="k">Box Sel (M)</span> drag a rectangle to select every box/mask inside it, then move/delete/re-class them together</div>
      <div class="row"><span class="k">Box (B)</span> drag corner-to-corner to draw a box</div>
      <div class="row"><span class="k">SAM (S)</span> drag a box around an object to segment it with the SAM server into the active class</div>
      <div class="row"><span class="k">Brush (D)</span> pressure-sensitive freehand stroke</div>
      <div class="row"><span class="k">Polygon (P)</span> tap vertices, double-tap or tap near the first vertex to close</div>
      <div class="row"><span class="k">Eraser (E)</span> scrub to thin brush strokes, or delete a whole box/polygon it touches</div>
      <div class="row"><span class="k">Delete (⌫)</span> remove the selected annotation</div>
      <h3>Shortcuts</h3>
      <div class="row"><span class="k">⌘Z / ⌘⇧Z</span> undo / redo</div>
      <div class="row"><span class="k">← / →</span> previous / next image</div>
      <div class="row"><span class="k">⌘S</span> save now</div>
      <div class="row"><span class="k">Esc</span> cancel an in-progress polygon</div>
      <h3>Workflow</h3>
      <div class="row"><span class="k">Queue</span> browse images</div>
      <div class="row"><span class="k">Scan</span> look for new images in the project's tiles folder</div>
      <div class="row"><span class="k">Export</span> write COCO + YOLO datasets to the project's exports dir</div>
      <div class="row"><span class="k">Download</span> download the COCO + YOLO dataset as a single zip</div>
      <div class="row"><span class="k">AI</span> set the YOLO and SAM server URLs; YOLO predicts the whole image, SAM segments whatever box you draw with the SAM tool — results are added as normal annotations you can edit or delete</div>
      <div class="row"><span class="k">Stats</span> annotation counts per class</div>
      <div class="row"><span class="k">Labels</span> add, remove, rename, recolor or drag-to-reorder labels</div>
      <div class="row"><span class="k">Preview / Ann</span> show prev/next image thumbnails, optionally with their annotations overlaid</div>
      <div class="row"><span class="k">Status</span> changes auto-save ~2s after you stop; the colored status shows if it's saved</div>
    </div>
  </main>
</div>
`

export const annotateView: View = {
  mount(container: HTMLElement, params: RouteParams): () => void {
    const slug = params.slug!
    container.innerHTML = ANNOTATE_HTML

    const store = new Store()
    const stageEl = container.querySelector<HTMLElement>('#stage-container')!
    const listEl = container.querySelector<HTMLElement>('#list')!
    const sortByEl = container.querySelector<HTMLSelectElement>('#list-sort-by')!
    const sortOrderEl = container.querySelector<HTMLButtonElement>('#list-sort-order')!
    let sortOrder: 'asc' | 'desc' = localStorage.getItem('annotate.sort.order') === 'desc' ? 'desc' : 'asc'
    sortByEl.value = localStorage.getItem('annotate.sort.by') === 'modified' ? 'modified' : 'name'
    sortOrderEl.textContent = sortOrder === 'asc' ? '↑' : '↓'
    const statsEl = container.querySelector<HTMLElement>('#stats')!
    const statusEl = container.querySelector<HTMLElement>('#status')!
    const titleEl = container.querySelector<HTMLElement>('#project-title')!
    const undoBtn = container.querySelector<HTMLButtonElement>('#undo')!
    const redoBtn = container.querySelector<HTMLButtonElement>('#redo')!
    const btnSelect = container.querySelector<HTMLButtonElement>('#btn-select')!
    const btnBox = container.querySelector<HTMLButtonElement>('#btn-box')!
    const btnSam = container.querySelector<HTMLButtonElement>('#btn-sam')!
    const btnBrush = container.querySelector<HTMLButtonElement>('#btn-brush')!
    const btnEraser = container.querySelector<HTMLButtonElement>('#btn-eraser')!
    const btnPolygon = container.querySelector<HTMLButtonElement>('#btn-polygon')!
    const btnMarquee = container.querySelector<HTMLButtonElement>('#btn-marquee')!
    const btnDelete = container.querySelector<HTMLButtonElement>('#btn-delete')!
    const btnRemoveVertex = container.querySelector<HTMLButtonElement>('#btn-remove-vertex')!
    const previewBtn = container.querySelector<HTMLButtonElement>('#preview-btn')!
    const annBtn = container.querySelector<HTMLButtonElement>('#ann-btn')!
    const previewSize = container.querySelector<HTMLInputElement>('#preview-size')!
    const prevThumb = container.querySelector<HTMLElement>('#prev-thumb')!
    const nextThumb = container.querySelector<HTMLElement>('#next-thumb')!
    const saveBtn = container.querySelector<HTMLButtonElement>('#save-btn')!
    const prevImgBtn = container.querySelector<HTMLButtonElement>('#prev-img')!
    const nextImgBtn = container.querySelector<HTMLButtonElement>('#next-img')!
    const scanBtn = container.querySelector<HTMLButtonElement>('#scan-btn')!
    const exportBtn = container.querySelector<HTMLButtonElement>('#export-btn')!
    const downloadBtn = container.querySelector<HTMLButtonElement>('#download-btn')!
    const aiBtn = container.querySelector<HTMLButtonElement>('#ai-btn')!
    const aiEl = container.querySelector<HTMLElement>('#ai')!
    const aiUrl = container.querySelector<HTMLInputElement>('#ai-url')!
    const aiStatus = container.querySelector<HTMLElement>('#ai-status')!
    const samUrlInput = container.querySelector<HTMLInputElement>('#sam-url')!
    const samStatus = container.querySelector<HTMLElement>('#sam-status')!
    const samModelEl = container.querySelector<HTMLSelectElement>('#sam-model')!
    const samLoadBtn = container.querySelector<HTMLButtonElement>('#sam-load')!
    const samModelStatus = container.querySelector<HTMLElement>('#sam-model-status')!
    const helpBtn = container.querySelector<HTMLButtonElement>('#help-btn')!
    const helpEl = container.querySelector<HTMLElement>('#help')!
    let yoloUrl: string | null = null
    let samUrl: string | null = null
    let samModel: string | null = null

    const { stage, destroy: destroyStage } = createStage(stageEl)
    const viewport = new Viewport(stage)
    const ctx: CanvasCtx = {
      viewport,
      annotations: viewport.annotations,
      boxesGroup: viewport.boxesGroup,
      masksGroup: viewport.masksGroup,
      ui: viewport.ui,
      store,
    }

    const session = new Session(
      slug,
      { image_id: '', filename: '', width: 0, height: 0, status: 'pending', annotator: '', updated: null, box_count: 0, mask_count: 0 },
      null,
    )
    const selectTool = new SelectTool(ctx, session)
    const boxTool = new BoxTool(ctx, session)
    const brushTool = new BrushTool(ctx, session)
    const eraserTool = new EraserTool(ctx, session)
    const polygonTool = new PolygonTool(ctx, session)
    const marqueeTool = new MarqueeTool(ctx, session, selectTool)
    const samTool = new SamBoxTool(ctx, session, slug, (t) =>
      setStatus(t, t.startsWith('segment failed') || t.startsWith('no mask') ? 'error' : 'unsaved'),
      () => samModel,
    )
    const toolManager = new ToolManager(
      {
        select: selectTool,
        box: boxTool,
        sam: samTool,
        brush: brushTool,
        eraser: eraserTool,
        polygon: polygonTool,
        marquee: marqueeTool,
      },
      'box',
    )

    const router = new PointerRouter(stageEl, {
      penStart: (p, pressure) => {
        if (spaceDown) {
          panStart = p
          return
        }
        toolManager.active.penStart?.(p, pressure)
      },
      penMove: (p, coalesced, pressures) => {
        if (spaceDown && panStart) {
          viewport.panBy(p.x - panStart.x, p.y - panStart.y)
          panStart = p
          return
        }
        toolManager.active.penMove?.(p, coalesced, pressures)
      },
      penEnd: () => {
        if (spaceDown && panStart) {
          panStart = null
          return
        }
        toolManager.active.penEnd?.()
      },
      touchChange: (touches, change) => viewport.handleTouches(touches, change),
      beforeTouch: (p) => {
        const shape = viewport.layerRef.getIntersection(p)
        if (!shape) return false
        return (
          shape.getParent() === ctx.boxesGroup ||
          shape.getParent() === ctx.masksGroup ||
          shape.getParent() === selectTool.tr ||
          shape.getParent() === selectTool.handlesGroup
        )
      },
    })
    viewport.onZoom = () => selectTool.rebuildHandles()

    let spaceDown = false
    let panStart: { x: number; y: number } | null = null
    const onSpaceDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) spaceDown = true
    }
    const onSpaceUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceDown = false
        panStart = null
      }
    }
    document.addEventListener('keydown', onSpaceDown)
    document.addEventListener('keyup', onSpaceUp)
    // Desktop zoom: wheel (incl. trackpad pinch, which Chrome reports as
    // ctrl+wheel) zooms around the cursor instead of the whole browser UI.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = stageEl.getBoundingClientRect()
      viewport.zoomAround(
        { x: e.clientX - r.left, y: e.clientY - r.top },
        viewport.group.scaleX() * Math.pow(1.001, -e.deltaY),
      )
    }
    stageEl.addEventListener('wheel', onWheel, { passive: false })
    void router

    let tileImage: Konva.Image | null = null

    function setStatus(text: string, kind?: 'saved' | 'unsaved' | 'error') {
      statusEl.textContent = text
      statusEl.className = kind ?? ''
    }

    function refreshStatus(text?: string) {
      const rec = store.current
      if (!rec) return setStatus('idle')
      if (text === undefined) {
        const state = session.dirty ? 'unsaved' : rec.updated ? 'saved' : 'no edits'
        setStatus(`${rec.filename} · ${state}`, state as 'saved' | 'unsaved')
        return
      }
      let kind: 'saved' | 'unsaved' | 'error' | undefined
      if (text.startsWith('save failed')) kind = 'error'
      else if (text === 'saved') kind = 'saved'
      else kind = 'unsaved'
      setStatus(`${rec.filename} · ${text}`, kind)
    }

    function updateUndoButtons() {
      undoBtn.disabled = !session.canUndo()
      redoBtn.disabled = !session.canRedo()
    }

    function onSessionChange() {
      renderBoxes(ctx, session.doc.boxes, (r) => selectTool.wireBox(r))
      renderMasks(ctx, session.doc.masks, (n) => selectTool.wireMask(n))
      selectTool.restore()
      refreshStatus()
      updateUndoButtons()
    }

    function loadAdjacent(delta: number) {
      if (!store.current) return
      const i = store.images.findIndex((r) => r.image_id === store.current!.image_id)
      const rec = store.images[i + delta]
      if (rec) loadImage(rec)
    }

    function updateNavButtons() {
      const i = store.current
        ? store.images.findIndex((r) => r.image_id === store.current!.image_id)
        : -1
      prevImgBtn.disabled = i <= 0
      nextImgBtn.disabled = i < 0 || i >= store.images.length - 1
      updatePreviews(i)
    }

    function applyPreviewSize(px: number) {
      for (const t of [prevThumb, nextThumb]) t.style.width = t.style.height = `${px}px`
    }

    // Neighbor annotation docs, cached per mount so back/forth navigation
    // only fetches each image once.
    const annCache = new Map<string, AnnotationDoc | null>()
    // Per-element render counter: renderThumb awaits the doc fetch, so a newer
    // call can supersede an in-flight one — the stale call must not append.
    const renderSeq = new Map<HTMLElement, number>()

    async function renderThumb(el: HTMLElement, rec: ImageRecord | undefined) {
      const seq = (renderSeq.get(el) ?? 0) + 1
      renderSeq.set(el, seq)
      el.classList.toggle('on', !!rec)
      if (!rec) return
      const url = api.imageFileUrl(slug, rec.image_id)
      let doc: AnnotationDoc | null = null
      if (annEnabled) {
        const cached = annCache.get(rec.image_id)
        if (cached !== undefined) {
          doc = cached
        } else {
          try {
            doc = await api.getAnnotation(slug, rec.image_id)
          } catch {
            doc = null
          }
          annCache.set(rec.image_id, doc)
        }
      }
      if (renderSeq.get(el) !== seq) return // superseded by a newer render
      el.innerHTML = ''
      if (!annEnabled) {
        const img = document.createElement('img')
        img.src = url
        img.draggable = false
        el.append(img)
        return
      }
      const canvas = document.createElement('canvas')
      el.append(canvas)
      const img = new Image()
      img.onload = () => {
        if (renderSeq.get(el) !== seq) return
        // Contain-fit into the thumb box (canvas is sized to the display box,
        // not the image's intrinsic size, so the whole tile stays visible).
        const dpr = window.devicePixelRatio || 1
        const box = el.clientWidth
        canvas.width = box * dpr
        canvas.height = box * dpr
        const g = canvas.getContext('2d')!
        g.setTransform(dpr, 0, 0, dpr, 0, 0)
        g.fillStyle = '#111827'
        g.fillRect(0, 0, box, box)
        const s = Math.min(box / img.naturalWidth, box / img.naturalHeight)
        const w = img.naturalWidth * s
        const h = img.naturalHeight * s
        const ox = (box - w) / 2
        const oy = (box - h) / 2
        g.drawImage(img, ox, oy, w, h)
        if (doc) {
          g.save()
          g.translate(ox, oy)
          g.scale(s, s)
          drawAnnOverlay(g, doc, s)
          g.restore()
        }
      }
      img.src = url
    }

    function drawAnnOverlay(g: CanvasRenderingContext2D, doc: AnnotationDoc, scale: number) {
      const color = (classId: number) =>
        store.classes.find((c) => c.id === classId)?.color ?? '#9ca3af'
      const lw = 1 / scale // keep strokes ~1 display px (thin) at any zoom
      for (const b of doc.boxes) {
        g.fillStyle = color(b.class_id) + '33'
        g.strokeStyle = color(b.class_id)
        g.lineWidth = lw
        g.fillRect(b.x, b.y, b.w, b.h)
        g.strokeRect(b.x, b.y, b.w, b.h)
      }
      for (const m of doc.masks) {
        if (m.points.length < 2) continue
        const c = color(m.class_id)
        g.beginPath()
        g.moveTo(m.points[0][0], m.points[0][1])
        for (const [x, y] of m.points.slice(1)) g.lineTo(x, y)
        if (m.type === 'polygon') {
          g.closePath()
          g.fillStyle = c + '33'
          g.fill()
        }
        g.strokeStyle = c
        g.lineWidth = lw
        g.stroke()
      }
    }

    function updatePreviews(i: number) {
      if (!previewEnabled) return
      void renderThumb(prevThumb, store.images[i - 1])
      void renderThumb(nextThumb, store.images[i + 1])
    }

    let previewEnabled = localStorage.getItem('annotate.preview.enabled') === '1'
    let annEnabled = localStorage.getItem('annotate.preview.annotations') === '1'
    previewBtn.classList.toggle('active', previewEnabled)
    annBtn.classList.toggle('active', annEnabled)
    previewSize.hidden = !previewEnabled
    annBtn.hidden = !previewEnabled
    previewSize.value = localStorage.getItem('annotate.preview.size') ?? '128'
    applyPreviewSize(Number(previewSize.value))
    previewBtn.addEventListener('click', () => {
      previewEnabled = !previewEnabled
      localStorage.setItem('annotate.preview.enabled', previewEnabled ? '1' : '0')
      previewBtn.classList.toggle('active', previewEnabled)
      previewSize.hidden = !previewEnabled
      annBtn.hidden = !previewEnabled
      if (!previewEnabled) {
        prevThumb.classList.remove('on')
        nextThumb.classList.remove('on')
      } else {
        const i = store.current
          ? store.images.findIndex((r) => r.image_id === store.current!.image_id)
          : -1
        updatePreviews(i)
      }
    })
    annBtn.addEventListener('click', () => {
      annEnabled = !annEnabled
      localStorage.setItem('annotate.preview.annotations', annEnabled ? '1' : '0')
      annBtn.classList.toggle('active', annEnabled)
      const i = store.current
        ? store.images.findIndex((r) => r.image_id === store.current!.image_id)
        : -1
      updatePreviews(i)
    })
    previewSize.addEventListener('input', () => {
      localStorage.setItem('annotate.preview.size', previewSize.value)
      applyPreviewSize(Number(previewSize.value))
      // Re-render so the canvas internal resolution tracks the new box size.
      if (previewEnabled && annEnabled) {
        const i = store.current
          ? store.images.findIndex((r) => r.image_id === store.current!.image_id)
          : -1
        updatePreviews(i)
      }
    })

    async function loadImage(rec: ImageRecord) {
      // Flush pending edits and drop the stale annCache entry for the outgoing
      // image before switching, so the prev preview re-fetches the saved doc.
      if (store.current && store.current.image_id !== rec.image_id) {
        await session.save()
        annCache.delete(store.current.image_id)
      }
      store.current = rec
      updateNavButtons()
      listEl.classList.remove('open')
      setStatus(`loading ${rec.filename}`)
      let existing = null
      try {
        existing = await api.getAnnotation(slug, rec.image_id)
      } catch {
        existing = null
      }
      session.load(rec, existing)
      onSessionChange()
      const img = new Image()
      img.src = api.imageFileUrl(slug, rec.image_id)
      img.onload = () => {
        tileImage?.destroy()
        tileImage = new Konva.Image({ image: img, listening: false })
        viewport.group.add(tileImage)
        tileImage.moveToBottom()
        viewport.fit(img.naturalWidth, img.naturalHeight)
      }
      img.onerror = () => setStatus(`failed to load ${rec.filename}`)
    }

    function renderList() {
      const rowsEl = listEl.querySelector<HTMLElement>('#list-rows')!
      rowsEl.innerHTML = ''
      for (const rec of store.images) {
        const row = document.createElement('div')
        row.className = 'tile-row'
        const meta = document.createElement('div')
        meta.className = 'meta'
        meta.innerHTML = `<div>${rec.filename}</div><div class="sub">${rec.width}×${rec.height} · ${rec.box_count} boxes</div>`
        const badge = document.createElement('span')
        badge.className = `badge ${rec.status}`
        badge.textContent = rec.status
        row.append(meta, badge)
        row.addEventListener('click', () => loadImage(rec))
        rowsEl.append(row)
      }
      listEl.querySelector<HTMLElement>('#list-count')!.textContent = `${store.images.length} images`
      updateNavButtons()
    }

    async function reloadImages() {
      try {
        store.images = await api.getImages(slug, undefined, sortByEl.value as 'name' | 'modified', sortOrder)
      } catch (e) {
        setStatus(`load failed: ${(e as Error).message}`, 'error')
        return
      }
      renderList()
    }

    function setTool(name: string) {
      toolManager.set(name)
      btnSelect.classList.toggle('active', name === 'select')
      btnBox.classList.toggle('active', name === 'box')
      btnSam.classList.toggle('active', name === 'sam')
      btnBrush.classList.toggle('active', name === 'brush')
      btnEraser.classList.toggle('active', name === 'eraser')
      btnPolygon.classList.toggle('active', name === 'polygon')
      btnMarquee.classList.toggle('active', name === 'marquee')
    }

    function setActiveClass(classId: number) {
      store.activeClassId = classId
      highlightActive(container, store)
      selectTool.applyClass(classId)
    }

    btnSelect.addEventListener('click', () => setTool('select'))
    btnBox.addEventListener('click', () => setTool('box'))
    btnSam.addEventListener('click', () => setTool('sam'))
    btnBrush.addEventListener('click', () => setTool('brush'))
    btnEraser.addEventListener('click', () => setTool('eraser'))
    btnPolygon.addEventListener('click', () => setTool('polygon'))
    btnMarquee.addEventListener('click', () => setTool('marquee'))
    prevImgBtn.addEventListener('click', () => loadAdjacent(-1))
    nextImgBtn.addEventListener('click', () => loadAdjacent(1))
    undoBtn.addEventListener('click', () => session.undo())
    redoBtn.addEventListener('click', () => session.redo())
    btnDelete.addEventListener('click', () => selectTool.deleteSelected())
    btnRemoveVertex.addEventListener('click', () => selectTool.removeSelectedVertex())
    selectTool.onVertexSelect = ({ index, count }) => {
      btnRemoveVertex.disabled = index === null || count <= 3
    }
    saveBtn.addEventListener('click', () => session.save())
    scanBtn.addEventListener('click', async () => {
      setStatus('scanning…', 'unsaved')
      try {
        const r = await api.scanImages(slug)
        store.images = await api.getImages(slug, undefined, sortByEl.value as 'name' | 'modified', sortOrder)
        renderList()
        setStatus(`scan: ${r.total} images`, 'saved')
      } catch (e) {
        setStatus(`scan failed: ${(e as Error).message}`, 'error')
      }
    })
    exportBtn.addEventListener('click', async () => {
      setStatus('exporting…', 'unsaved')
      try {
        const r = await api.exportData(slug)
        setStatus(`exported ${r.images} images (${r.coco_annotations} COCO, ${r.yolo_files} YOLO)`, 'saved')
      } catch (e) {
        setStatus(`export failed: ${(e as Error).message}`, 'error')
      }
    })
    downloadBtn.addEventListener('click', () => {
      setStatus('preparing zip…', 'unsaved')
      window.location.href = api.downloadDatasetUrl(slug)
    })
    aiBtn.addEventListener('click', async () => {
      aiUrl.value = yoloUrl ?? ''
      samUrlInput.value = samUrl ?? ''
      aiEl.classList.toggle('open')
      if (aiEl.classList.contains('open')) await refreshSamModels()
    })

    async function refreshSamModels() {
      if (!samUrl) {
        samModelStatus.textContent = 'no SAM server URL set'
        return
      }
      try {
        const r = await api.getSamModels(slug)
        samModelEl.innerHTML = r.models
          .map((m) => `<option value="${m.key}">${m.key}</option>`)
          .join('')
        const chosen = samModel ?? r.active?.key ?? null
        if (chosen) samModelEl.value = chosen
        samModelStatus.textContent = r.active
          ? `server active: ${r.active.key}`
          : 'server: no model loaded yet'
      } catch (e) {
        samModelStatus.textContent = `models: ${(e as Error).message}`
      }
    }

    samModelEl.addEventListener('change', () => {
      samModel = samModelEl.value || null
      samModelStatus.textContent = `will use: ${samModel ?? 'server default'}`
    })

    samLoadBtn.addEventListener('click', async () => {
      const m = samModelEl.value
      if (!m) {
        samModelStatus.textContent = 'no model selected'
        return
      }
      samModelStatus.textContent = 'loading…'
      try {
        const p = await api.updateProject(slug, { sam_model: m })
        samModel = p.sam_model
        await api.loadSamModel(slug, m)
        samModelStatus.textContent = `loaded ${m} on the server`
      } catch (e) {
        samModelStatus.textContent = `load failed: ${(e as Error).message}`
      }
    })
    container.querySelector<HTMLElement>('#ai-close')!.addEventListener('click', () =>
      aiEl.classList.remove('open'),
    )
    container.querySelector<HTMLElement>('#sam-save')!.addEventListener('click', async () => {
      const url = samUrlInput.value.trim()
      samStatus.textContent = 'saving…'
      try {
        const p = await api.updateProject(slug, { sam_url: url })
        samUrl = p.sam_url
        samStatus.textContent = samUrl ? 'URL saved' : 'saved (no server set)'
      } catch (e) {
        samStatus.textContent = `save failed: ${(e as Error).message}`
      }
    })
    container.querySelector<HTMLElement>('#ai-save')!.addEventListener('click', async () => {
      const url = aiUrl.value.trim()
      aiStatus.textContent = 'saving…'
      try {
        const p = await api.updateProject(slug, { yolo_url: url })
        yoloUrl = p.yolo_url
        aiStatus.textContent = yoloUrl ? 'URL saved' : 'saved (no server set)'
      } catch (e) {
        aiStatus.textContent = `save failed: ${(e as Error).message}`
      }
    })
    container.querySelector<HTMLElement>('#ai-predict')!.addEventListener('click', async () => {
      const rec = store.current
      if (!rec) {
        aiStatus.textContent = 'no image loaded'
        return
      }
      // Auto-save the URL if the user edited it since the last save.
      const url = aiUrl.value.trim()
      if (url !== (yoloUrl ?? '')) {
        aiStatus.textContent = 'saving URL…'
        try {
          const p = await api.updateProject(slug, { yolo_url: url })
          yoloUrl = p.yolo_url
        } catch (e) {
          aiStatus.textContent = `save failed: ${(e as Error).message}`
          return
        }
      }
      if (!yoloUrl) {
        aiStatus.textContent = 'no YOLO server URL set — enter one above and click Predict'
        return
      }
      aiStatus.textContent = 'predicting…'
      try {
        const r = await api.predict(slug, rec.image_id)
        if (r.boxes.length === 0 && r.masks.length === 0) {
          aiStatus.textContent =
            r.unmapped.length
              ? `no predictions (unmapped classes: ${r.unmapped.join(', ')})`
              : 'no predictions'
          return
        }
        session.begin()
        for (const b of r.boxes) {
          session.doc.boxes.push({
            id: `box_${Date.now().toString(36)}_${b.x}_${b.y}`,
            class_id: b.class_id,
            x: Math.round(b.x),
            y: Math.round(b.y),
            w: Math.round(b.w),
            h: Math.round(b.h),
          })
        }
        for (const m of r.masks) {
          session.doc.masks.push({
            id: `poly_${Date.now().toString(36)}_${m.points[0]?.[0] ?? 0}_${m.points[0]?.[1] ?? 0}`,
            class_id: m.class_id,
            type: 'polygon',
            points: m.points,
          })
        }
        session.end()
        const n = r.boxes.length + r.masks.length
        aiStatus.textContent = `+${n} predictions added — review, edit or delete; autosaves`
        if (r.unmapped.length) aiStatus.textContent += ` (ignored: ${r.unmapped.join(', ')})`
      } catch (e) {
        aiStatus.textContent = `predict failed: ${(e as Error).message}`
      }
    })
    helpBtn.addEventListener('click', () => helpEl.classList.toggle('open'))
    container.querySelector<HTMLElement>('#help-close')!.addEventListener('click', () =>
      helpEl.classList.remove('open'),
    )
    container.querySelector<HTMLElement>('#list-btn')!.addEventListener('click', () => {
      listEl.classList.toggle('open')
    })
    sortByEl.addEventListener('change', () => {
      localStorage.setItem('annotate.sort.by', sortByEl.value)
      void reloadImages()
    })
    sortOrderEl.addEventListener('click', () => {
      sortOrder = sortOrder === 'asc' ? 'desc' : 'asc'
      localStorage.setItem('annotate.sort.order', sortOrder)
      sortOrderEl.textContent = sortOrder === 'asc' ? '↑' : '↓'
      void reloadImages()
    })
    container.querySelector<HTMLElement>('#projects-btn')!.addEventListener('click', () =>
      navigate(`/p/${slug}`),
    )

    async function openStats() {
      const p = await api.getProgress(slug)
      const swatches = store.classes
        .map((c) => `<span class="swatch" style="background:${c.color}"></span>`)
        .join('')

      // Current image section (from the live session doc, not the API).
      const rec = store.current
      const perClass: number[] = []
      for (const c of store.classes) {
        const boxes = session.doc.boxes.filter((b) => b.class_id === c.id).length
        const masks = session.doc.masks.filter((m) => m.class_id === c.id).length
        perClass.push(boxes + masks)
      }
      const imgRows: [string, string][] = rec
        ? [
            ['annotations', String(session.doc.boxes.length + session.doc.masks.length)],
            ['boxes', String(session.doc.boxes.length)],
            ['masks', String(session.doc.masks.length)],
            ...store.classes.map((c, i) => [c.name, String(perClass[i])] as [string, string]),
          ]
        : [['no image loaded', '—']]

      const rows: [string, string][] = [
        ['total', String(p.total)],
        ['annotated', String(p.annotated)],
        ['pending', String(p.pending)],
        ['skipped', String(p.skipped)],
      ]
      for (const c of store.classes) {
        const n = p.per_class[String(c.id)] ?? 0
        rows.push([c.name, String(n)])
      }

      const section = (title: string, data: [string, string][]) =>
        `<h2>${title}</h2>` +
        data.map(([k, v]) => `<div class="row"><span class="k">${k}</span><span>${v}</span></div>`).join('')

      statsEl.innerHTML =
        `<button class="close">✕</button>` +
        section(`Progress ${swatches}`, rows) +
        section(rec ? `Current · ${rec.filename}` : 'Current image', imgRows)
      statsEl.classList.add('open')
      statsEl.querySelector('.close')!.addEventListener('click', () => statsEl.classList.remove('open'))
    }

    container.querySelector<HTMLElement>('#stats-btn')!.addEventListener('click', () => openStats())

    function onKey(e: KeyboardEvent) {
      const k = e.key.toLowerCase()
      if (e.metaKey || e.ctrlKey) {
        if (k === 'z') {
          e.preventDefault()
          e.shiftKey ? session.redo() : session.undo()
        } else if (k === 's') {
          e.preventDefault()
          session.save()
        }
        return
      }
      if (k === 'v') setTool('select')
      else if (k === 'b') setTool('box')
      else if (k === 's') setTool('sam')
      else if (k === 'd') setTool('brush')
      else if (k === 'e') setTool('eraser')
      else if (k === 'p') setTool('polygon')
      else if (k === 'm') setTool('marquee')
      else if (k === 'arrowleft') loadAdjacent(-1)
      else if (k === 'arrowright') loadAdjacent(1)
      else if (k === 'escape') setTool('box')
      else if (k === 'delete' || k === 'backspace') {
        if (!selectTool.hasSelectedVertex) selectTool.deleteSelected()
        else selectTool.removeSelectedVertex()
      }
      else {
        const c = store.classes.find((c) => c.hotkey === k)
        if (c) setActiveClass(c.id)
      }
    }
    document.addEventListener('keydown', onKey)

    async function boot() {
      const wantId = new URLSearchParams(location.search).get('img')
      try {
        store.classes = await api.getClasses(slug)
        store.images = await api.getImages(slug, undefined, sortByEl.value as 'name' | 'modified', sortOrder)
      } catch (e) {
        setStatus(`API error: ${(e as Error).message}`)
        return
      }
      renderPalette(container, store, (c: ClassDef) => setActiveClass(c.id))
      highlightActive(container, store)
      renderList()
      initLabelsModal(container, store, slug, (classes) => {
        store.classes = classes
        if (!store.classes.some((c) => c.id === store.activeClassId)) {
          store.activeClassId = store.classes[0]?.id ?? -1
        }
        renderPalette(container, store, (c: ClassDef) => setActiveClass(c.id))
        highlightActive(container, store)
        onSessionChange()
        setStatus('labels saved', 'saved')
      })
      session.onChange = onSessionChange
      session.onStatus = refreshStatus
      const target = wantId
        ? store.images.find((i) => i.image_id === wantId)
        : undefined
      if (target) {
        loadImage(target)
      } else if (store.images.length > 0) {
        loadImage(store.images[0])
      } else {
        setStatus('no tiles yet — upload images on the project page')
      }
    }

    api.getProject(slug)
      .then((p) => {
        titleEl.textContent = p.name
        titleEl.title = p.slug
        yoloUrl = p.yolo_url
        samUrl = p.sam_url
        samModel = p.sam_model
      })
      .catch(() => {
        titleEl.textContent = slug
      })

    void boot()

    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('keydown', onSpaceDown)
      document.removeEventListener('keyup', onSpaceUp)
      stageEl.removeEventListener('wheel', onWheel)
      tileImage?.destroy()
      destroyStage()
    }
  },
}
