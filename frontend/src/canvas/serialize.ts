import Konva from 'konva'
import { Box, ClassDef, Mask } from '../api'
import { CanvasCtx } from './context'
import { PressureRibbon, StrokePoint } from './pressure-ribbon'

export function classColor(classes: ClassDef[], classId: number): string {
  return classes.find((c) => c.id === classId)?.color ?? '#9ca3af'
}

// #rrggbb + alpha suffix, e.g. "#ff3b30" -> "#ff3b3022" (semi-transparent fill).
export function colorWithAlpha(hex: string): string {
  return hex + '22'
}

export function rectFromBox(b: Box, ctx: CanvasCtx): Konva.Rect {
  const color = classColor(ctx.store.classes, b.class_id)
  const rect = new Konva.Rect({
    x: b.x,
    y: b.y,
    width: b.w,
    height: b.h,
    stroke: color,
    strokeWidth: 2,
    strokeScaleEnabled: false, // keep a constant screen-width stroke under zoom
    fill: colorWithAlpha(color),
    draggable: false,
    id: b.id,
  })
  rect.setAttr('classId', b.class_id)
  return rect
}

export function boxFromRect(rect: Konva.Rect): Box {
  return {
    id: rect.id(),
    class_id: rect.getAttr('classId') as number,
    x: Math.round(rect.x()),
    y: Math.round(rect.y()),
    w: Math.round(rect.width()),
    h: Math.round(rect.height()),
  }
}

export function polygonFromMask(m: Mask, ctx: CanvasCtx): Konva.Line {
  const color = classColor(ctx.store.classes, m.class_id)
  const points: number[] = []
  for (const p of m.points) points.push(p[0], p[1])
  const line = new Konva.Line({
    points,
    closed: true,
    fill: colorWithAlpha(color),
    stroke: color,
    strokeWidth: 2,
    strokeScaleEnabled: false, // keep a constant screen-width stroke under zoom
    id: m.id,
  })
  line.setAttr('classId', m.class_id)
  return line
}

export function ribbonFromMask(m: Mask, ctx: CanvasCtx): PressureRibbon {
  const color = classColor(ctx.store.classes, m.class_id)
  const points: StrokePoint[] = m.points.map((p) => ({
    x: p[0],
    y: p[1],
    pressure: p.length > 2 ? p[2] : 1,
  }))
  const ribbon = new PressureRibbon({
    fill: color,
    strokeEnabled: false,
    id: m.id,
  })
  ribbon.setAttr('classId', m.class_id)
  ribbon.setPoints(points)
  return ribbon
}

// Rebuild box nodes only. Any annotation nodes left directly in the
// annotations group (from older buggy boxes) are removed so they can't ghost.
export function renderBoxes(ctx: CanvasCtx, boxes: Box[], onRect?: (r: Konva.Rect) => void) {
  clearOrphans(ctx)
  ctx.viewport.boxesGroup.destroyChildren()
  for (const b of boxes) {
    const rect = rectFromBox(b, ctx)
    onRect?.(rect)
    ctx.viewport.boxesGroup.add(rect)
  }
  ctx.viewport.layerRef.batchDraw()
}

// Rebuild mask (brush stroke / polygon) nodes only.
export function renderMasks(ctx: CanvasCtx, masks: Mask[], onNode?: (n: Konva.Shape) => void) {
  clearOrphans(ctx)
  ctx.viewport.masksGroup.destroyChildren()
  for (const m of masks) {
    const node = m.type === 'polygon' ? polygonFromMask(m, ctx) : ribbonFromMask(m, ctx)
    onNode?.(node)
    ctx.viewport.masksGroup.add(node)
  }
  ctx.viewport.layerRef.batchDraw()
}

// Remove annotation nodes that live directly in the annotations group (should
// only ever contain boxesGroup + masksGroup).
function clearOrphans(ctx: CanvasCtx) {
  for (const n of ctx.annotations.getChildren()) {
    if (n !== ctx.viewport.boxesGroup && n !== ctx.viewport.masksGroup) n.destroy()
  }
}

// Shift a mask's stored points by (dx, dy) — used when dragging a mask.
export function shiftMask(m: Mask, dx: number, dy: number) {
  m.points = m.points.map((p) => [p[0] + dx, p[1] + dy, ...(p.length > 2 ? [p[2]] : [])])
}
