import Konva from 'konva'
import { TouchPoint } from '../input/pointer'

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

// All geometry lives in image-pixel coordinates inside this group; zoom = group
// scale, pan = group position. Touch gestures (drag to pan, pinch to zoom) are
// computed here from raw touch points.
export class Viewport {
  group: Konva.Group
  annotations: Konva.Group
  ui: Konva.Group
  private layer: Konva.Layer
  private imageW = 0
  private imageH = 0
  private lastPan?: { x: number; y: number }
  private gesture?: { prevDist: number; prevMid: { x: number; y: number } }
  private minScale = 0.05
  private maxScale = 16
  onZoom?: () => void

  readonly boxesGroup: Konva.Group
  readonly masksGroup: Konva.Group

  constructor(private stage: Konva.Stage) {
    this.layer = new Konva.Layer()
    this.stage.add(this.layer)
    this.group = new Konva.Group({ name: 'viewport' })
    this.annotations = new Konva.Group({ name: 'annotations' })
    this.boxesGroup = new Konva.Group({ name: 'boxes' })
    this.masksGroup = new Konva.Group({ name: 'masks' })
    this.ui = new Konva.Group({ name: 'ui' })
    this.annotations.add(this.boxesGroup, this.masksGroup)
    this.layer.add(this.group)
    this.group.add(this.annotations, this.ui)
  }

  get layerRef() {
    return this.layer
  }

  get width() {
    return this.stage.width()
  }

  get height() {
    return this.stage.height()
  }

  // Convert a stage (container) coordinate into image-pixel coordinates.
  toImage(x: number, y: number): { x: number; y: number } {
    const s = this.group.scaleX()
    return { x: (x - this.group.x()) / s, y: (y - this.group.y()) / s }
  }

  fit(imageW: number, imageH: number) {
    this.imageW = imageW
    this.imageH = imageH
    const s = Math.min(this.width / imageW, this.height / imageH)
    this.group.scale({ x: s, y: s })
    this.group.position({
      x: (this.width - imageW * s) / 2,
      y: (this.height - imageH * s) / 2,
    })
    this.minScale = Math.min(0.05, s * 0.5)
    this.layer.batchDraw()
  }

  panBy(dx: number, dy: number) {
    this.group.position(this.clampPos(this.group.x() + dx, this.group.y() + dy))
    this.layer.batchDraw()
  }

  handleTouches(touches: TouchPoint[], change: 'add' | 'move' | 'remove') {
    if (touches.length === 1) {
      const t = touches[0]
      if (change === 'add') this.lastPan = { x: t.x, y: t.y }
      else if (change === 'move' && this.lastPan) {
        const dx = t.x - this.lastPan.x
        const dy = t.y - this.lastPan.y
        this.lastPan = { x: t.x, y: t.y }
        this.panBy(dx, dy)
      }
    } else if (touches.length === 2) {
      const dist = Math.hypot(touches[0].x - touches[1].x, touches[0].y - touches[1].y)
      const mid = { x: (touches[0].x + touches[1].x) / 2, y: (touches[0].y + touches[1].y) / 2 }
      if (change === 'add') {
        this.gesture = { prevDist: dist, prevMid: mid }
      } else if (change === 'move' && this.gesture) {
        this.zoomAround(mid, this.group.scaleX() * (dist / this.gesture.prevDist))
        this.gesture = { prevDist: dist, prevMid: mid }
      }
    } else if (change === 'remove') {
      this.gesture = undefined
      this.lastPan = undefined
    }
  }

  zoomAround(mid: { x: number; y: number }, newScale: number) {
    const oldScale = this.group.scaleX()
    const s = clamp(newScale, this.minScale, this.maxScale)
    const worldX = (mid.x - this.group.x()) / oldScale
    const worldY = (mid.y - this.group.y()) / oldScale
    this.group.scale({ x: s, y: s })
    this.group.position(this.clampPos(mid.x - worldX * s, mid.y - worldY * s))
    this.onZoom?.()
  }

  private clampPos(x: number, y: number) {
    const s = this.group.scaleX()
    const iw = this.imageW * s
    const ih = this.imageH * s
    const margin = 0.5 * Math.min(this.width, this.height)
    return {
      x: clamp(x, this.width - iw - margin, margin),
      y: clamp(y, this.height - ih - margin, margin),
    }
  }
}
