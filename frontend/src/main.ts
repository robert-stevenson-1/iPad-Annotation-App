import Konva from 'konva'
import { ImageRecord, api } from './api'
import { Viewport } from './canvas/viewport'
import { createStage } from './canvas/stage'
import { PointerRouter } from './input/pointer'
import { Store } from './state/store'

const store = new Store()

const container = document.getElementById('stage-container')!
const listEl = document.getElementById('list')!
const statusEl = document.getElementById('status')!

const stage = createStage(container)
const viewport = new Viewport(stage)

const router = new PointerRouter(container, {
  touchChange: (touches, change) => viewport.handleTouches(touches, change),
})
void router

let tileImage: Konva.Image | null = null

async function loadImage(rec: ImageRecord) {
  store.current = rec
  listEl.classList.remove('open')
  store.doc = await api.getAnnotation(rec.image_id)
  setStatus(rec.filename)
  const img = new Image()
  img.src = api.imageFileUrl(rec.image_id)
  img.onload = () => {
    tileImage?.destroy()
    tileImage = new Konva.Image({ image: img })
    viewport.group.add(tileImage)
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
    meta.innerHTML = `<div>${rec.filename}</div><div class="sub">${rec.width}×${rec.height}</div>`
    const badge = document.createElement('span')
    badge.className = `badge ${rec.status}`
    badge.textContent = rec.status
    row.append(meta, badge)
    row.addEventListener('click', () => loadImage(rec))
    listEl.append(row)
  }
}

function setStatus(text: string) {
  statusEl.textContent = text
}

document.getElementById('list-btn')!.addEventListener('click', () => {
  listEl.classList.toggle('open')
})

async function boot() {
  try {
    store.classes = await api.getClasses()
    store.images = await api.getImages()
  } catch (e) {
    setStatus(`API error: ${(e as Error).message}`)
    return
  }
  renderList()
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
