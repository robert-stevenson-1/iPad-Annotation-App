import Konva from 'konva'
import { CanvasCtx, Pt } from '../canvas/context'
import { Session } from '../state/session'
import { SelectTool } from './select'
import { Tool } from './tool'

// Box-select: drag a rubber-band rectangle; every box/mask whose bounding box
// intersects it gets selected (great for grabbing thin or clustered objects).
export class MarqueeTool implements Tool {
  name = 'marquee'
  private start: Pt | null = null
  private cur: Pt | null = null
  private rect: Konva.Rect | null = null

  constructor(
    private ctx: CanvasCtx,
    private session: Session,
    private select: SelectTool,
  ) {}

  penStart(p: Pt) {
    // If the pointer lands on a selected annotation, don't start a marquee —
    // let the node drag handlers move the whole group instead.
    if (this.hitsSelected(p)) return
    this.select.selectMany([]) // starting a fresh marquee clears prior selection
    this.start = p
    this.cur = p
    const ip = this.ctx.viewport.toImage(p.x, p.y)
    this.rect = new Konva.Rect({
      x: ip.x,
      y: ip.y,
      width: 0,
      height: 0,
      stroke: '#ffffff',
      strokeWidth: 1,
      strokeScaleEnabled: false,
      dash: [4, 4],
      listening: false,
    })
    this.ctx.ui.add(this.rect)
  }

  private hitsSelected(p: Pt): boolean {
    const shape = this.ctx.viewport.layerRef.getIntersection(p)
    return !!shape && this.select.selectedIds.has(shape.id())
  }

  penMove(p: Pt, coalesced: Pt[]) {
    if (!this.rect || !this.start) return
    const last = coalesced[coalesced.length - 1] ?? p
    this.cur = last
    // Rect lives in the (scaled) ui group, so position it in image coords.
    const a = this.ctx.viewport.toImage(Math.min(this.start.x, last.x), Math.min(this.start.y, last.y))
    const b = this.ctx.viewport.toImage(Math.max(this.start.x, last.x), Math.max(this.start.y, last.y))
    this.rect.setAttrs({
      x: a.x,
      y: a.y,
      width: b.x - a.x,
      height: b.y - a.y,
    })
    this.ctx.viewport.layerRef.batchDraw()
  }

  penEnd() {
    if (!this.rect || !this.start || !this.cur) {
      this.cancel()
      return
    }
    const a = this.ctx.viewport.toImage(Math.min(this.start.x, this.cur.x), Math.min(this.start.y, this.cur.y))
    const b = this.ctx.viewport.toImage(Math.max(this.start.x, this.cur.x), Math.max(this.start.y, this.cur.y))
    const ids: string[] = []
    for (const box of this.session.doc.boxes) {
      if (rectsOverlap(a.x, a.y, b.x, b.y, box.x, box.y, box.w, box.h)) ids.push(box.id)
    }
    for (const m of this.session.doc.masks) {
      const xs = m.points.map((p) => p[0])
      const ys = m.points.map((p) => p[1])
      const mx = Math.min(...xs)
      const my = Math.min(...ys)
      if (rectsOverlap(a.x, a.y, b.x, b.y, mx, my, Math.max(...xs) - mx, Math.max(...ys) - my)) {
        ids.push(m.id)
      }
    }
    this.rect.destroy()
    this.rect = null
    this.start = null
    this.cur = null
    this.select.selectMany(ids)
  }

  onActivate() {
    this.select.enableDragging()
  }

  onDeactivate() {
    this.cancel()
    this.select.disableDragging()
  }

  private cancel() {
    this.rect?.destroy()
    this.rect = null
    this.start = null
    this.cur = null
  }
}

function rectsOverlap(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, w3: number, h3: number): boolean {
  return x1 < x3 + w3 && x2 > x3 && y1 < y3 + h3 && y2 > y3
}
