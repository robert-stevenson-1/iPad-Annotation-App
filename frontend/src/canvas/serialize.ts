import Konva from 'konva'
import { Box, ClassDef } from '../api'
import { CanvasCtx } from './context'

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

// Rebuild all box nodes from the document. Called on load and on undo/redo.
export function renderBoxes(ctx: CanvasCtx, boxes: Box[], onRect?: (r: Konva.Rect) => void) {
  ctx.annotations.destroyChildren()
  for (const b of boxes) {
    const rect = rectFromBox(b, ctx)
    onRect?.(rect)
    ctx.annotations.add(rect)
  }
  ctx.viewport.layerRef.batchDraw()
}
