import { CanvasCtx, Pt } from '../canvas/context'
import { classColor } from '../canvas/serialize'
import { PressureRibbon, StrokePoint } from '../canvas/pressure-ribbon'
import { Session } from '../state/session'
import { Tool } from './tool'

// Freehand pressure-sensitive brush stroke using coalesced pointer events.
export class BrushTool implements Tool {
  name = 'brush'
  private ribbon: PressureRibbon | null = null
  private points: StrokePoint[] = []

  constructor(
    private ctx: CanvasCtx,
    private session: Session,
  ) {}

  penStart(p: Pt, pressure?: number) {
    this.session.begin()
    const ip = this.ctx.viewport.toImage(p.x, p.y)
    this.points = [{ x: ip.x, y: ip.y, pressure: pressure ?? 0.5 }]
    const color = classColor(this.ctx.store.classes, this.ctx.store.activeClassId)
    this.ribbon = new PressureRibbon({
      fill: color,
      strokeEnabled: false,
      id: `mask_${Date.now().toString(36)}`,
    })
    this.ribbon.setAttr('classId', this.ctx.store.activeClassId)
    this.ribbon.baseRadius = 3
    this.ribbon.pressureScale = 6
    this.ctx.ui.add(this.ribbon)
    this.ribbon.setPoints(this.points)
  }

  penMove(_p: Pt, coalesced: Pt[], pressures?: number[]) {
    if (!this.ribbon) return
    for (let i = 0; i < coalesced.length; i++) {
      const ip = this.ctx.viewport.toImage(coalesced[i].x, coalesced[i].y)
      const pr = pressures?.[i] ?? 0.5
      this.points.push({ x: ip.x, y: ip.y, pressure: pr })
    }
    this.ribbon.setPoints(this.points)
  }

  penEnd() {
    if (!this.ribbon || this.points.length < 2) {
      this.ribbon?.destroy()
      this.ribbon = null
      this.points = []
      return
    }
    const ribbon = this.ribbon
    ribbon.moveTo(this.ctx.viewport.masksGroup)
    this.session.doc.masks.push({
      id: ribbon.id(),
      class_id: this.ctx.store.activeClassId,
      type: 'brush',
      points: this.points.map((p) => [p.x, p.y, p.pressure]),
    })
    this.ribbon = null
    this.points = []
    this.session.end()
  }
}
