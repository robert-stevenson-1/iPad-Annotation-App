import { CanvasCtx, Pt } from '../canvas/context'
import { renderMasks } from '../canvas/serialize'
import { Session } from '../state/session'
import { Tool } from './tool'

// Eraser: removes points from existing brush strokes within a radius.
// Strokes with <2 points remaining are deleted.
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
    const r2 = this.radius * this.radius
    let changed = false
    this.session.doc.masks = this.session.doc.masks.filter((m) => {
      if (m.type !== 'brush') return true
      const before = m.points.length
      m.points = m.points.filter((pt) => {
        const dx = pt[0] - ip.x, dy = pt[1] - ip.y
        return dx * dx + dy * dy > r2
      })
      if (m.points.length !== before) changed = true
      return m.points.length >= 2
    })
    if (changed) renderMasks(this.ctx, this.session.doc.masks)
  }
}
