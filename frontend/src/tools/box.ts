import Konva from 'konva'
import { CanvasCtx, Pt } from '../canvas/context'
import { classColor, colorWithAlpha } from '../canvas/serialize'
import { Session } from '../state/session'
import { Tool } from './tool'

let uid = 0
const newId = () => `box_${Date.now().toString(36)}_${uid++}`

// Drag corner-to-corner with the pencil to draw a box in image coordinates.
export class BoxTool implements Tool {
  name = 'box'
  private rect: Konva.Rect | null = null
  private start: Pt | null = null

  constructor(
    private ctx: CanvasCtx,
    private session: Session,
  ) {}

  penStart(p: Pt) {
    this.session.begin()
    this.start = this.ctx.viewport.toImage(p.x, p.y)
    const color = classColor(this.ctx.store.classes, this.ctx.store.activeClassId)
    this.rect = new Konva.Rect({
      x: this.start.x,
      y: this.start.y,
      width: 0,
      height: 0,
      stroke: color,
      strokeWidth: 2,
      strokeScaleEnabled: false,
      fill: colorWithAlpha(color),
      draggable: false,
    })
    this.ctx.ui.add(this.rect)
  }

  penMove(p: Pt) {
    if (!this.rect || !this.start) return
    const cur = this.ctx.viewport.toImage(p.x, p.y)
    this.rect.setAttrs({
      x: Math.min(this.start.x, cur.x),
      y: Math.min(this.start.y, cur.y),
      width: Math.abs(cur.x - this.start.x),
      height: Math.abs(cur.y - this.start.y),
    })
  }

  penEnd() {
    if (!this.rect) return
    const r = this.rect
    this.rect = null
    if (r.width() < 4 || r.height() < 4) {
      r.destroy()
      return
    }
    const id = newId()
    r.id(id)
    r.setAttr('classId', this.ctx.store.activeClassId)
    r.moveTo(this.ctx.viewport.boxesGroup)
    this.session.doc.boxes.push({
      id,
      class_id: this.ctx.store.activeClassId,
      x: Math.round(r.x()),
      y: Math.round(r.y()),
      w: Math.round(r.width()),
      h: Math.round(r.height()),
    })
    this.session.end()
  }
}
