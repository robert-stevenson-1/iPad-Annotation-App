import { CanvasCtx, Pt } from '../canvas/context'
import { renderBoxes, renderMasks } from '../canvas/serialize'
import { Session } from '../state/session'
import { Tool } from './tool'

// Eraser: thins brush strokes within a radius; deletes whole boxes that the
// erase circle overlaps and whole polygons the erase point lands inside.
export class EraserTool implements Tool {
  name = 'eraser'
  private radius = 20

  constructor(
    private ctx: CanvasCtx,
    private session: Session,
  ) {}

  penStart(p: Pt) {
    this.session.begin()
    this.erase(p)
  }

  penMove(_p: Pt, coalesced: Pt[]) {
    for (const pt of coalesced) this.erase(pt)
  }

  penEnd() {
    this.session.end()
  }

  private erase(p: Pt) {
    const ip = this.ctx.viewport.toImage(p.x, p.y)
    const r = this.radius
    let changed = false

    // Brush strokes: thin points, drop strokes with <2 points left.
    const beforeMasks = this.session.doc.masks.length
    this.session.doc.masks = this.session.doc.masks.filter((m) => {
      if (m.type === 'brush') {
        m.points = m.points.filter((pt) => {
          const dx = pt[0] - ip.x, dy = pt[1] - ip.y
          return dx * dx + dy * dy > r * r
        })
        return m.points.length >= 2
      }
      // Polygons: delete if the eraser lands inside.
      return !pointInPolygon(ip, m.points)
    })
    if (this.session.doc.masks.length !== beforeMasks) changed = true

    // Boxes: delete if the erase circle overlaps the box.
    const beforeBoxes = this.session.doc.boxes.length
    this.session.doc.boxes = this.session.doc.boxes.filter((b) => {
      const cx = Math.min(Math.max(ip.x, b.x), b.x + b.w)
      const cy = Math.min(Math.max(ip.y, b.y), b.y + b.h)
      return (ip.x - cx) * (ip.x - cx) + (ip.y - cy) * (ip.y - cy) > r * r
    })
    if (this.session.doc.boxes.length !== beforeBoxes) changed = true

    if (changed) {
      renderBoxes(this.ctx, this.session.doc.boxes)
      renderMasks(this.ctx, this.session.doc.masks)
    }
  }
}

// Ray-casting point-in-polygon test. `pts` are [x, y] or [x, y, ...] lists.
export function pointInPolygon(p: Pt, pts: number[][]): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1]
    const xj = pts[j][0], yj = pts[j][1]
    if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}
