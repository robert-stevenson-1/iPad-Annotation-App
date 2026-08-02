import Konva from 'konva'
import { CanvasCtx, Pt } from '../canvas/context'
import { classColor, colorWithAlpha, shiftMask } from '../canvas/serialize'
import { Session } from '../state/session'
import { Tool } from './tool'

// Select/move/resize/delete/class-assign for boxes AND masks (brush + polygon).
// Boxes get the Konva Transformer for resize; masks get a dashed outline and
// drag-to-move. Drag uses Konva's built-in drag; both respond to pen and to
// touch that lands directly on an annotation (the pointer router skips panning
// for those touches), so pencil and finger navigation coexist.
export class SelectTool implements Tool {
  name = 'select'
  tr: Konva.Transformer
  selected: Konva.Shape | null = null
  private selectedId: string | null = null
  private selectedKind: 'box' | 'mask' | null = null
  private outline: Konva.Rect | null = null
  private _active = false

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
      if (!(r instanceof Konva.Rect)) return
      r.width(r.width() * r.scaleX())
      r.height(r.height() * r.scaleY())
      r.scaleX(1)
      r.scaleY(1)
      this.sync(r)
      this.session.end()
    })
  }

  penStart(p: Pt) {
    const node = this.pick(p)
    this.select(node)
  }

  // Hit-test with small probes for accuracy: try the exact point, then offsets.
  private pick(p: Pt): Konva.Shape | null {
    const probes = [
      { x: 0, y: 0 },
      { x: 6, y: 0 }, { x: -6, y: 0 }, { x: 0, y: 6 }, { x: 0, y: -6 },
      { x: 8, y: 8 }, { x: -8, y: 8 }, { x: 8, y: -8 }, { x: -8, y: -8 },
    ]
    for (const o of probes) {
      const shape = this.ctx.viewport.layerRef.getIntersection({ x: p.x + o.x, y: p.y + o.y })
      if (shape) {
        const parent = shape.getParent()
        if (parent === this.ctx.boxesGroup || parent === this.ctx.masksGroup) return shape
      }
    }
    return null
  }

  select(node: Konva.Shape | null) {
    if (this.selected) {
      const c = classColor(this.ctx.store.classes, this.selected.getAttr('classId'))
      this.selected.stroke(c)
      this.selected.strokeWidth(2)
    }
    this.selected = node
    this.selectedId = node ? node.id() : null
    this.selectedKind = node && node.getParent() === this.ctx.boxesGroup ? 'box' : node ? 'mask' : null

    if (this.outline) {
      this.outline.destroy()
      this.outline = null
    }

    if (node && this.selectedKind === 'box') {
      this.tr.nodes([node as Konva.Rect])
      node.stroke('#ffffff').strokeWidth(3)
    } else if (node && this.selectedKind === 'mask') {
      this.tr.nodes([])
      node.stroke('#ffffff').strokeWidth(3)
      this.showOutline(node)
    } else {
      this.tr.nodes([])
    }
    this.ctx.viewport.layerRef.batchDraw()
  }

  private showOutline(node: Konva.Shape) {
    // Bounding box in viewport-group space (the outline lives in the ui group).
    const box = node.getClientRect({ relativeTo: this.ctx.viewport.group })
    if (this.outline) {
      this.outline.setAttrs({ x: box.x, y: box.y, width: box.width, height: box.height })
      this.outline.moveToTop()
    } else {
      this.outline = new Konva.Rect({
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        stroke: '#ffffff',
        strokeWidth: 2,
        strokeScaleEnabled: false,
        dash: [8, 6],
        listening: false,
      })
      this.ctx.ui.add(this.outline)
    }
  }

  // Re-find the selected node after a re-render (ids are stable).
  restore() {
    if (!this.selectedId) return
    const found =
      this.ctx.viewport.boxesGroup.findOne(`#${this.selectedId}`) ??
      this.ctx.viewport.masksGroup.findOne(`#${this.selectedId}`)
    const node = found ? (found as Konva.Shape) : null
    if (node) {
      this.selected = node
      this.selectedKind = node.getParent() === this.ctx.boxesGroup ? 'box' : 'mask'
      if (this.selectedKind === 'box') {
        this.tr.nodes([node])
        node.stroke('#ffffff').strokeWidth(3)
      } else {
        this.tr.nodes([])
        node.stroke('#ffffff').strokeWidth(3)
        this.showOutline(node)
      }
      this.ctx.viewport.layerRef.batchDraw()
    }
  }

  // Drag wiring for boxes: live Konva drag, synced on dragend.
  wireBox(rect: Konva.Rect) {
    rect.draggable(this._active)
    rect.on('dragstart', () => this.session.begin())
    rect.on('dragend', () => {
      this.sync(rect)
      this.session.end()
    })
  }

  // Drag wiring for masks: Konva moves the node; commit shifts stored points
  // by the delta and resets position (geometry lives in the points array).
  wireMask(node: Konva.Shape) {
    node.draggable(this._active)
    node.on('dragstart', () => this.session.begin())
    node.on('dragend', () => {
      const dx = node.x()
      const dy = node.y()
      if (dx || dy) {
        node.x(0)
        node.y(0)
        const m = this.session.doc.masks.find((m) => m.id === node.id())
        if (m) shiftMask(m, dx, dy)
      }
      this.session.end()
    })
  }

  sync(rect: Konva.Rect) {
    const box = this.session.doc.boxes.find((b) => b.id === rect.id())
    if (box) {
      box.x = Math.round(rect.x())
      box.y = Math.round(rect.y())
      box.w = Math.round(rect.width())
      box.h = Math.round(rect.height())
    }
  }

  applyClass(classId: number) {
    const node = this.selected
    if (!node) return
    this.session.begin()
    node.setAttr('classId', classId)
    if (this.selectedKind === 'box') {
      const color = classColor(this.ctx.store.classes, classId)
      node.fill(colorWithAlpha(color))
      this.sync(node as Konva.Rect)
    } else {
      const m = this.session.doc.masks.find((m) => m.id === node.id())
      if (m) m.class_id = classId
    }
    this.session.end() // onChange re-renders; main calls restore()
  }

  deleteSelected() {
    const node = this.selected
    if (!node) return
    this.session.begin()
    if (this.selectedKind === 'box') {
      this.session.doc.boxes = this.session.doc.boxes.filter((b) => b.id !== node.id())
    } else {
      this.session.doc.masks = this.session.doc.masks.filter((m) => m.id !== node.id())
    }
    this.select(null)
    this.session.end()
  }

  onActivate() {
    this._active = true
    this.tr.listening(true)
    this.ctx.boxesGroup.getChildren().forEach((n) => n.draggable(true))
    this.ctx.masksGroup.getChildren().forEach((n) => n.draggable(true))
  }

  onDeactivate() {
    this._active = false
    this.tr.listening(false)
    this.ctx.boxesGroup.getChildren().forEach((n) => n.draggable(false))
    this.ctx.masksGroup.getChildren().forEach((n) => n.draggable(false))
    this.select(null)
  }
}
