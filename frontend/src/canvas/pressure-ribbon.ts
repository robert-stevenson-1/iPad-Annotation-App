import Konva from 'konva'

export interface StrokePoint {
  x: number
  y: number
  pressure: number
}

// A filled polygon "ribbon" whose width varies with per-point pressure.
// Used on-canvas for live rendering; exported to raster masks on save.
export class PressureRibbon extends Konva.Shape {
  _points: StrokePoint[] = []
  baseRadius = 4
  pressureScale = 8

  setPoints(pts: StrokePoint[]) {
    this._points = pts
    this.getLayer()?.batchDraw()
  }

  _sceneFunc(context: Konva.Context) {
    const ctx = context._context
    const pts = this._points
    if (pts.length === 0) return

    if (pts.length === 1) {
      const r = pts[0].pressure * this.pressureScale + this.baseRadius
      ctx.beginPath()
      ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2)
      context.fillStrokeShape(this)
      return
    }

    const left: { x: number; y: number }[] = []
    const right: { x: number; y: number }[] = []

    for (let i = 0; i < pts.length; i++) {
      const { x, y, pressure } = pts[i]
      const r = pressure * this.pressureScale + this.baseRadius

      let dx: number, dy: number
      if (i === 0) {
        dx = pts[1].x - x
        dy = pts[1].y - y
      } else if (i === pts.length - 1) {
        dx = x - pts[i - 1].x
        dy = y - pts[i - 1].y
      } else {
        dx = pts[i + 1].x - pts[i - 1].x
        dy = pts[i + 1].y - pts[i - 1].y
      }
      const len = Math.sqrt(dx * dx + dy * dy) || 1
      const nx = -dy / len
      const ny = dx / len

      left.push({ x: x + nx * r, y: y + ny * r })
      right.push({ x: x - nx * r, y: y - ny * r })
    }

    ctx.beginPath()
    // Round start cap
    const first = pts[0]
    const firstR = first.pressure * this.pressureScale + this.baseRadius
    ctx.arc(first.x, first.y, firstR, Math.atan2(left[0].y - first.y, left[0].x - first.x), Math.atan2(right[0].y - first.y, right[0].x - first.x), true)
    // Left edge forward
    for (const p of left) ctx.lineTo(p.x, p.y)
    // Round end cap
    const last = pts[pts.length - 1]
    const lastR = last.pressure * this.pressureScale + this.baseRadius
    ctx.arc(last.x, last.y, lastR, Math.atan2(right[right.length - 1].y - last.y, right[right.length - 1].x - last.x), Math.atan2(left[left.length - 1].y - last.y, left[left.length - 1].x - last.x), false)
    // Right edge backward
    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y)
    ctx.closePath()
    context.fillStrokeShape(this)
  }

  // Hit region: a constant-width polyline covering the full stroke.
  _hitFunc(context: Konva.Context) {
    const ctx = context._context
    const maxR = this.pressureScale + this.baseRadius
    if (this._points.length < 2) {
      const p = this._points[0]
      if (p) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, maxR, 0, Math.PI * 2)
        ctx.fill()
      }
      return
    }
    ctx.beginPath()
    ctx.moveTo(this._points[0].x, this._points[0].y)
    for (let i = 1; i < this._points.length; i++) {
      ctx.lineTo(this._points[i].x, this._points[i].y)
    }
    ctx.lineWidth = maxR * 2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.stroke()
  }
}
