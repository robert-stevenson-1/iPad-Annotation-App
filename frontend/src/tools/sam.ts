import Konva from 'konva'
import { SegmentPrompt, api } from '../api'
import { CanvasCtx, Pt } from '../canvas/context'
import { classColor, colorWithAlpha } from '../canvas/serialize'
import { Session } from '../state/session'
import { Tool } from './tool'

let uid = 0
const newId = () => `poly_${Date.now().toString(36)}_${uid++}`

// Draw a box around an object with the pencil; the box is sent to the SAM
// server which returns a polygon mask, imported under the active class.
export class SamBoxTool implements Tool {
  name = 'sam'
  private rect: Konva.Rect | null = null
  private start: Pt | null = null
  private busy = false

  constructor(
    private ctx: CanvasCtx,
    private session: Session,
    private slug: string,
    private onStatus: (text: string) => void,
    private getModel: () => string | null,
  ) {}

  penStart(p: Pt) {
    if (this.busy) return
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

  async penEnd() {
    if (this.busy) return
    if (!this.rect) return
    const r = this.rect
    this.rect = null
    const w = r.width()
    const h = r.height()
    const x = r.x()
    const y = r.y()
    r.destroy()
    if (w < 4 || h < 4) return

    const classId = this.ctx.store.activeClassId
    const W = this.session.doc.width || this.ctx.viewport.imageW
    const H = this.session.doc.height || this.ctx.viewport.imageH
    const box: [number, number, number, number] = [
      Math.round(Math.max(0, Math.min(x, W))),
      Math.round(Math.max(0, Math.min(y, H))),
      Math.round(Math.max(0, Math.min(x + w, W))),
      Math.round(Math.max(0, Math.min(y + h, H))),
    ]
    this.busy = true
    this.onStatus('segmenting…')
    try {
      const model = this.getModel()
      const prompt: SegmentPrompt = { class_id: classId, box }
      if (model) prompt.model = model
      const res = await api.segmentImage(this.slug, this.session.doc.image_id, prompt)
      if (res.masks.length === 0) {
        this.onStatus('no mask returned — try a tighter box')
        return
      }
      this.session.begin()
      for (const m of res.masks) {
        this.session.doc.masks.push({
          id: newId(),
          class_id: classId,
          type: 'polygon',
          points: m.points,
        })
      }
      this.session.end()
      this.onStatus(
        `+${res.masks.length} mask${res.masks.length > 1 ? 's' : ''} — review, edit or delete; autosaves`,
      )
    } catch (e) {
      this.onStatus(`segment failed: ${(e as Error).message}`)
    } finally {
      this.busy = false
    }
  }
}
