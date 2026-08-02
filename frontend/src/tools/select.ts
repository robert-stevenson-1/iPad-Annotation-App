import Konva from 'konva'
import { CanvasCtx, Pt } from '../canvas/context'
import { boxFromRect, classColor, colorWithAlpha } from '../canvas/serialize'
import { Session } from '../state/session'
import { Tool } from './tool'

// Select/move/resize/delete/class-assign for boxes. Konva Transformer handles
// resize; box-body drag uses Konva's built-in drag. Both respond to pen and to
// touch that lands directly on a box (the pointer router skips panning for
// those touches), so pencil and finger navigation coexist.
export class SelectTool implements Tool {
  name = 'select'
  tr: Konva.Transformer
  selected: Konva.Rect | null = null

  constructor(
    private ctx: CanvasCtx,
    private session: Session,
  ) {
    this.tr = new Konva.Transformer({
      rotateEnabled: false,
      flipEnabled: false,
      borderStroke: '#ffffff',
      anchorStroke: '#ffffff',
      anchorSize: 14,
      anchorCornerRadius: 4,
      boundBoxFunc: (oldBox, newBox) => {
        if (newBox.width < 8 || newBox.height < 8) return oldBox
        return newBox
      },
      listening: false,
    })
    ctx.ui.add(this.tr)

    this.tr.on('transformstart', () => this.session.begin())
    this.tr.on('transformend', () => {
      const r = this.selected
      if (!r) return
      r.width(r.width() * r.scaleX())
      r.height(r.height() * r.scaleY())
      r.scaleX(1)
      r.scaleY(1)
      this.sync(r)
      this.session.end()
    })
  }

  penStart(p: Pt) {
    const shape = this.ctx.viewport.layerRef.getIntersection(p)
    if (shape && shape.getParent() === this.ctx.annotations) {
      this.select(shape as Konva.Rect)
    } else {
      this.select(null)
    }
  }

  select(rect: Konva.Rect | null) {
    if (this.selected) {
      const c = classColor(this.ctx.store.classes, this.selected.getAttr('classId'))
      this.selected.stroke(c).strokeWidth(2)
    }
    this.selected = rect
    if (rect) {
      this.tr.nodes([rect])
      rect.stroke('#ffffff').strokeWidth(3)
    } else {
      this.tr.nodes([])
    }
    this.ctx.viewport.layerRef.batchDraw()
  }

  sync(rect: Konva.Rect) {
    const box = this.session.doc.boxes.find((b) => b.id === rect.id())
    if (box) Object.assign(box, boxFromRect(rect))
  }

  applyClass(classId: number) {
    const r = this.selected
    if (!r) return
    this.session.begin()
    r.setAttr('classId', classId)
    const color = classColor(this.ctx.store.classes, classId)
    r.fill(colorWithAlpha(color))
    this.sync(r)
    this.session.end()
  }

  deleteSelected() {
    const r = this.selected
    if (!r) return
    this.session.begin()
    this.session.doc.boxes = this.session.doc.boxes.filter((b) => b.id !== r.id())
    r.destroy()
    this.select(null)
    this.session.end()
  }

  onActivate() {
    this.tr.listening(true)
    this.ctx.annotations.getChildren().forEach((n: Konva.Node) => (n as Konva.Rect).draggable(true))
  }

  onDeactivate() {
    this.tr.listening(false)
    this.ctx.annotations.getChildren().forEach((n: Konva.Node) => (n as Konva.Rect).draggable(false))
  }
}
