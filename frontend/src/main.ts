import Konva from 'konva'
import { ClassDef, ImageRecord, api } from './api'
import { CanvasCtx } from './canvas/context'
import { renderBoxes, renderMasks } from './canvas/serialize'
import { createStage } from './canvas/stage'
import { Viewport } from './canvas/viewport'
import { PointerRouter } from './input/pointer'
import { Session } from './state/session'
import { Store } from './state/store'
import { BrushTool } from './tools/brush'
import { BoxTool } from './tools/box'
import { EraserTool } from './tools/eraser'
import { MarqueeTool } from './tools/marquee'
import { PolygonTool } from './tools/polygon'
import { SelectTool } from './tools/select'
import { ToolManager } from './tools/tool'
import { highlightActive, renderPalette } from './ui/palette'
import { initLabelsModal } from './ui/labels'

const store = new Store()

const container = document.getElementById('stage-container')!
const listEl = document.getElementById('list')!
const statsEl = document.getElementById('stats')!
const statusEl = document.getElementById('status')!
const undoBtn = document.getElementById('undo') as HTMLButtonElement
const redoBtn = document.getElementById('redo') as HTMLButtonElement
const btnSelect = document.getElementById('btn-select') as HTMLButtonElement
const btnBox = document.getElementById('btn-box') as HTMLButtonElement
const btnBrush = document.getElementById('btn-brush') as HTMLButtonElement
const btnEraser = document.getElementById('btn-eraser') as HTMLButtonElement
const btnPolygon = document.getElementById('btn-polygon') as HTMLButtonElement
const btnMarquee = document.getElementById('btn-marquee') as HTMLButtonElement
const btnDelete = document.getElementById('btn-delete') as HTMLButtonElement
const saveBtn = document.getElementById('save-btn') as HTMLButtonElement
const scanBtn = document.getElementById('scan-btn') as HTMLButtonElement
const exportBtn = document.getElementById('export-btn') as HTMLButtonElement
const helpBtn = document.getElementById('help-btn') as HTMLButtonElement
const helpEl = document.getElementById('help')!

const stage = createStage(container)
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
  { image_id: '', filename: '', width: 0, height: 0, status: 'pending', annotator: '', updated: null, box_count: 0, mask_count: 0 },
  null,
)
const selectTool = new SelectTool(ctx, session)
const boxTool = new BoxTool(ctx, session)
const brushTool = new BrushTool(ctx, session)
const eraserTool = new EraserTool(ctx, session)
const polygonTool = new PolygonTool(ctx, session)
const marqueeTool = new MarqueeTool(ctx, session, selectTool)
const toolManager = new ToolManager(
  { select: selectTool, box: boxTool, brush: brushTool, eraser: eraserTool, polygon: polygonTool, marquee: marqueeTool },
  'box',
)

const router = new PointerRouter(container, {
  penStart: (p, pressure) => toolManager.active.penStart?.(p, pressure),
  penMove: (p, coalesced, pressures) => toolManager.active.penMove?.(p, coalesced, pressures),
  penEnd: () => toolManager.active.penEnd?.(),
  touchChange: (touches, change) => viewport.handleTouches(touches, change),
  beforeTouch: (p) => {
    const shape = viewport.layerRef.getIntersection(p)
    if (!shape) return false
    return (
      shape.getParent() === ctx.boxesGroup ||
      shape.getParent() === ctx.masksGroup ||
      shape.getParent() === selectTool.tr
    )
  },
})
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

async function loadImage(rec: ImageRecord) {
  store.current = rec
  listEl.classList.remove('open')
  setStatus(`loading ${rec.filename}`)
  let existing = null
  try {
    existing = await api.getAnnotation(rec.image_id)
  } catch {
    existing = null
  }
  session.load(rec, existing)
  onSessionChange()
  const img = new Image()
  img.src = api.imageFileUrl(rec.image_id)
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
  listEl.innerHTML = ''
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
    listEl.append(row)
  }
}

function setTool(name: string) {
  toolManager.set(name)
  btnSelect.classList.toggle('active', name === 'select')
  btnBox.classList.toggle('active', name === 'box')
  btnBrush.classList.toggle('active', name === 'brush')
  btnEraser.classList.toggle('active', name === 'eraser')
  btnPolygon.classList.toggle('active', name === 'polygon')
  btnMarquee.classList.toggle('active', name === 'marquee')
}

function setActiveClass(classId: number) {
  store.activeClassId = classId
  highlightActive(store)
  selectTool.applyClass(classId)
}

btnSelect.addEventListener('click', () => setTool('select'))
btnBox.addEventListener('click', () => setTool('box'))
btnBrush.addEventListener('click', () => setTool('brush'))
btnEraser.addEventListener('click', () => setTool('eraser'))
btnPolygon.addEventListener('click', () => setTool('polygon'))
btnMarquee.addEventListener('click', () => setTool('marquee'))
undoBtn.addEventListener('click', () => session.undo())
redoBtn.addEventListener('click', () => session.redo())
btnDelete.addEventListener('click', () => selectTool.deleteSelected())
saveBtn.addEventListener('click', () => session.save())
scanBtn.addEventListener('click', async () => {
  setStatus('scanning…', 'unsaved')
  try {
    const r = await api.scanImages()
    store.images = await api.getImages()
    renderList()
    setStatus(`scan: ${r.total} images`, 'saved')
  } catch (e) {
    setStatus(`scan failed: ${(e as Error).message}`, 'error')
  }
})
exportBtn.addEventListener('click', async () => {
  setStatus('exporting…', 'unsaved')
  try {
    const r = await api.exportData()
    setStatus(`exported ${r.images} images (${r.coco_annotations} COCO, ${r.yolo_files} YOLO)`, 'saved')
  } catch (e) {
    setStatus(`export failed: ${(e as Error).message}`, 'error')
  }
})
helpBtn.addEventListener('click', () => helpEl.classList.toggle('open'))
document.getElementById('help-close')!.addEventListener('click', () => helpEl.classList.remove('open'))
document.getElementById('list-btn')!.addEventListener('click', () => {
  listEl.classList.toggle('open')
})

async function openStats() {
  const p = await api.getProgress()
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

document.getElementById('stats-btn')!.addEventListener('click', () => openStats())

document.addEventListener('keydown', (e) => {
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
  else if (k === 'd') setTool('brush')
  else if (k === 'e') setTool('eraser')
  else if (k === 'p') setTool('polygon')
  else if (k === 'm') setTool('marquee')
  else if (k === 'escape') setTool('box')
  else if (k === 'delete' || k === 'backspace') selectTool.deleteSelected()
  else {
    const c = store.classes.find((c) => c.hotkey === k)
    if (c) setActiveClass(c.id)
  }
})

async function boot() {
  try {
    store.classes = await api.getClasses()
    store.images = await api.getImages()
  } catch (e) {
    setStatus(`API error: ${(e as Error).message}`)
    return
  }
  renderPalette(store, (c: ClassDef) => setActiveClass(c.id))
  highlightActive(store)
  renderList()
  initLabelsModal(store, (classes) => {
    store.classes = classes
    if (!store.classes.some((c) => c.id === store.activeClassId)) {
      store.activeClassId = store.classes[0]?.id ?? -1
    }
    renderPalette(store, (c: ClassDef) => setActiveClass(c.id))
    highlightActive(store)
    onSessionChange()
    setStatus('labels saved', 'saved')
  })
  session.onChange = onSessionChange
  session.onStatus = refreshStatus
  if (store.images.length > 0) {
    loadImage(store.images[0])
  } else {
    setStatus('no tiles found — drop images into data/tiles and scan')
  }
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}

boot()
