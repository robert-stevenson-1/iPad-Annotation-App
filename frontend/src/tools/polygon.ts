import Konva from 'konva'
import { CanvasCtx, Pt } from '../canvas/context'
import { classColor, colorWithAlpha } from '../canvas/serialize'
import { Session } from '../state/session'
import { Tool } from './tool'

let uid = 0
const newId = () => `poly_${Date.now().toString(36)}_${uid++}`

// Tap to place vertices; close by double-tap or by tapping near the first
// vertex. The in-progress polygon is drawn into the ui group as an open Line.
export class PolygonTool implements Tool {
  name = 'polygon'
  private verts: Pt[] = []
  private preview: Konva.Line | null = null
  private cursor: Pt | null = null
  private lastTap: { t: number; p: Pt } | null = null

  constructor(
    private ctx: CanvasCtx,
    private session: Session,
  ) {}

  onActivate() {
    this.cancel()
  }

  onDeactivate() {
    this.cancel()
  }

  penStart(p: Pt) {
    const ip = this.ctx.viewport.toImage(p.x, p.y)
    const now = Date.now()
    const doubleTap =
      this.lastTap &&
      this.verts.length >= 2 &&
      now - this.lastTap.t < 350 &&
      Math.hypot(p.x - this.lastTap.p.x, p.y - this.lastTap.p.y) < 16
    const nearFirst =
      this.verts.length >= 3 && this.screenDist(this.verts[0], p) < 12

    if ((doubleTap || nearFirst) && this.verts.length >= 3) {
      this.finish()
      return
    }

    if (this.verts.length === 0) this.session.begin()
    this.lastTap = { t: now, p }
    this.verts.push(ip)
    this.cursor = ip
    this.redraw()
  }

  penMove(p: Pt, coalesced: Pt[]) {
    if (this.verts.length === 0) return
    const last = coalesced[coalesced.length - 1] ?? p
    this.cursor = this.ctx.viewport.toImage(last.x, last.y)
    this.redraw()
  }

  penEnd() {}

  // Distance in screen pixels between an image point and a pointer position.
  private screenDist(ip: Pt, p: Pt): number {
    const s = this.ctx.viewport.group.scaleX()
    return Math.hypot(ip.x * s + this.ctx.viewport.group.x() - p.x, ip.y * s + this.ctx.viewport.group.y() - p.y)
  }

  private redraw() {
    if (!this.preview) {
      const color = classColor(this.ctx.store.classes, this.ctx.store.activeClassId)
      this.preview = new Konva.Line({
        // Slightly thicker than the committed outline and translucent so the
        // image underneath stays visible while verifying placement.
        stroke: color + '88',
        strokeWidth: 3,
        strokeScaleEnabled: false,
        dash: [8, 6],
        listening: false,
      })
      this.ctx.ui.add(this.preview)
    }
    const pts: number[] = []
    for (const v of this.verts) pts.push(v.x, v.y)
    if (this.cursor && pts.length) pts.push(this.cursor.x, this.cursor.y)
    if (pts.length === 2) pts.push(pts[0], pts[1])
    this.preview.points(pts)
    this.ctx.viewport.layerRef.batchDraw()
  }

  private finish() {
    const preview = this.preview
    const verts = this.verts
    this.preview = null
    this.verts = []
    this.cursor = null
    this.lastTap = null
    if (!preview || verts.length < 3) {
      preview?.destroy()
      return
    }
    // Drop consecutive near-identical vertices (e.g. double-click add+close).
    const cleaned: Pt[] = []
    for (const v of verts) {
      const prev = cleaned[cleaned.length - 1]
      if (!prev || Math.hypot(v.x - prev.x, v.y - prev.y) > 2) cleaned.push(v)
    }
    if (cleaned.length < 3) {
      preview.destroy()
      return
    }
    const id = newId()
    const color = classColor(this.ctx.store.classes, this.ctx.store.activeClassId)
    const line = new Konva.Line({
      points: cleaned.flatMap((v) => [v.x, v.y]),
      closed: true,
      fill: colorWithAlpha(color),
      stroke: color,
      strokeWidth: 2,
      strokeScaleEnabled: false,
      id,
    })
    line.setAttr('classId', this.ctx.store.activeClassId)
    line.moveTo(this.ctx.viewport.masksGroup)
    this.session.doc.masks.push({
      id,
      class_id: this.ctx.store.activeClassId,
      type: 'polygon',
      points: cleaned.map((v) => [v.x, v.y]),
    })
    preview.destroy()
    this.session.end()
  }

  private cancel() {
    this.preview?.destroy()
    this.preview = null
    this.verts = []
    this.cursor = null
    this.lastTap = null
  }
}
