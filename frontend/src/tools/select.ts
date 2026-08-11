import Konva from 'konva'
import { Mask } from '../api'
import { CanvasCtx, Pt } from '../canvas/context'
import { classColor, colorWithAlpha, shiftMask } from '../canvas/serialize'
import { Session } from '../state/session'
import { Tool } from './tool'

// Select/move/resize/delete/class-assign for boxes AND masks (brush + polygon).
// Single boxes get the Konva Transformer for resize; masks get a dashed outline
// and drag-to-move; multiple selections (from the marquee tool) move as a group.
// A selected polygon also gets draggable vertex handles so it can be reshaped.
// Pick tolerance is generous (probes + nearest-bbox fallback) so thin boxes are
// selectable by tapping near them.
export class SelectTool implements Tool {
  name = 'select'
  tr: Konva.Transformer
  selectedIds = new Set<string>()
  private outline: Konva.Rect | null = null
  private _active = false
  // Vertex/midpoint handles for the selected polygon, in the ui group
  // (image coords). Handles are only rebuilt when the target changes.
  readonly handlesGroup: Konva.Group
  private handlesMaskId: string | null = null
  private handlesNode: Konva.Line | null = null
  private vertexCircles = new Map<number, Konva.Circle>()
  private selectedVertex: number | null = null
  // Fired when vertex selection changes so the view can enable/disable the
  // Remove-vertex button. `count` lets the view gray it out for 3-point polys.
  onVertexSelect?: (sel: { index: number | null; count: number }) => void

  constructor(
    private ctx: CanvasCtx,
    private session: Session,
  ) {
    this.tr = new Konva.Transformer({
      rotateEnabled: false,
      flipEnabled: false,
      borderStroke: '#ffffff',
      anchorStroke: '#ffffff',
      anchorSize: 10,
      anchorCornerRadius: 4,
      boundBoxFunc: (oldBox, newBox) => {
        if (newBox.width < 8 || newBox.height < 8) return oldBox
        return newBox
      },
      listening: false,
    })
    ctx.ui.add(this.tr)

    this.handlesGroup = new Konva.Group({ name: 'polygon-handles' })
    ctx.ui.add(this.handlesGroup)

    this.tr.on('transformstart', () => this.session.begin())
    this.tr.on('transformend', () => {
      for (const n of this.selectedNodes()) {
        if (n instanceof Konva.Rect) {
          if (n.scaleX() !== 1 || n.scaleY() !== 1) {
            n.width(n.width() * n.scaleX())
            n.height(n.height() * n.scaleY())
            n.scaleX(1)
            n.scaleY(1)
          }
          this.sync(n)
        } else {
          // Transformer moved the node; bake the offset into stored points.
          const dx = n.x()
          const dy = n.y()
          if (dx || dy) {
            n.x(0)
            n.y(0)
            const m = this.session.doc.masks.find((m) => m.id === n.id())
            if (m) shiftMask(m, dx, dy)
          }
        }
      }
      this.session.end()
    })
  }

  penStart(p: Pt) {
    const node = this.pick(p)
    this.selectedIds = node ? new Set([node.id()]) : new Set()
    this.refresh()
  }

  // Hit-test with probes, then a nearest-bbox fallback for thin/small targets.
  private pick(p: Pt): Konva.Shape | null {
    const probes = [
      { x: 0, y: 0 },
      { x: 6, y: 0 }, { x: -6, y: 0 }, { x: 0, y: 6 }, { x: 0, y: -6 },
      { x: 12, y: 0 }, { x: -12, y: 0 }, { x: 0, y: 12 }, { x: 0, y: -12 },
    ]
    for (const o of probes) {
      const shape = this.ctx.viewport.layerRef.getIntersection({ x: p.x + o.x, y: p.y + o.y })
      if (shape && this.isAnnotation(shape)) return shape
    }
    let best: Konva.Shape | null = null
    let bestDist = 20 // px; tap within this of any annotation selects it
    for (const n of this.allAnnotations()) {
      const d = distToRect(p, n.getClientRect())
      if (d < bestDist) {
        bestDist = d
        best = n
      }
    }
    return best
  }

  private isAnnotation(shape: Konva.Shape): boolean {
    const parent = shape.getParent()
    return parent === this.ctx.boxesGroup || parent === this.ctx.masksGroup
  }

  private allAnnotations(): Konva.Shape[] {
    return [
      ...this.ctx.viewport.boxesGroup.getChildren(),
      ...this.ctx.viewport.masksGroup.getChildren(),
    ] as Konva.Shape[]
  }

  selectedNodes(): Konva.Shape[] {
    const out: Konva.Shape[] = []
    for (const id of this.selectedIds) {
      const found =
        this.ctx.viewport.boxesGroup.findOne(`#${id}`) ??
        this.ctx.viewport.masksGroup.findOne(`#${id}`)
      if (found) out.push(found as Konva.Shape)
    }
    return out
  }

  // Select a set of annotations by id (used by the marquee tool).
  selectMany(ids: string[]) {
    this.selectedIds = new Set(ids)
    this.refresh()
  }

  private refresh() {
    // Reset all strokes to class colors, then highlight the selection.
    for (const n of this.allAnnotations()) {
      const c = classColor(this.ctx.store.classes, n.getAttr('classId'))
      n.stroke(c).strokeWidth(2)
    }
    const nodes = this.selectedNodes()
    for (const n of nodes) n.stroke('#ffffff').strokeWidth(3)

    if (this.outline) {
      this.outline.destroy()
      this.outline = null
    }

    if (nodes.length === 1 && nodes[0].getParent() === this.ctx.boxesGroup) {
      this.tr.nodes(nodes)
      this.tr.resizeEnabled(true)
    } else if (nodes.length === 1) {
      this.tr.nodes([])
      this.showOutline(nodes[0])
    } else if (nodes.length > 1) {
      // Multi-select: move as a group via node drag; no Transformer.
      this.tr.nodes([])
    } else {
      this.tr.nodes([])
    }
    this.syncHandles()
    this.ctx.viewport.layerRef.batchDraw()
  }

  private showOutline(node: Konva.Shape) {
    // Bounding box in viewport-group space (the outline lives in the ui group).
    const box = node.getClientRect({ relativeTo: this.ctx.viewport.group })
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

  // Show vertex handles when exactly one polygon mask is selected; hide them
  // otherwise. Handles are rebuilt only when the target mask or its Konva node
  // changed (re-renders replace nodes), so a drag starting on a handle isn't
  // interrupted by a rebuild.
  private syncHandles() {
    const nodes = this.selectedNodes()
    const single = nodes.length === 1 ? nodes[0] : null
    const polygon = single && single.getParent() === this.ctx.masksGroup
      ? this.session.doc.masks.find((m) => m.id === single!.id() && m.type === 'polygon')
      : null
    if (!polygon || !single) {
      this.destroyHandles()
      return
    }
    if (this.handlesMaskId !== polygon.id || this.handlesNode !== single) {
      this.destroyHandles()
      this.buildHandles(polygon, single as Konva.Line)
    }
  }

  private buildHandles(mask: Mask, line: Konva.Line) {
    this.handlesMaskId = mask.id
    this.handlesNode = line
    const scale = this.ctx.viewport.group.scaleX()
    const vr = 8 / scale // constant screen size
    const mr = 5 / scale
    for (let i = 0; i < mask.points.length; i++) {
      const [x, y] = mask.points[i]
      const c = new Konva.Circle({
        x,
        y,
        radius: vr,
        fill: i === this.selectedVertex ? '#ef4444' : '#ffffff',
        stroke: '#111827',
        strokeWidth: 1.5,
        strokeScaleEnabled: false,
        draggable: true,
      })
      this.wireVertex(c, i)
      this.vertexCircles.set(i, c)
      this.handlesGroup.add(c)
      // Midpoint handle: drag it (or tap it) to insert a vertex at that edge.
      const [nx, ny] = mask.points[(i + 1) % mask.points.length]
      const m = new Konva.Circle({
        x: (x + nx) / 2,
        y: (y + ny) / 2,
        radius: mr,
        fill: '#111827',
        stroke: '#ffffff',
        strokeWidth: 1,
        strokeScaleEnabled: false,
        draggable: true,
      })
      m.setAttr('insertAt', i + 1)
      this.wireMidpoint(m)
      this.handlesGroup.add(m)
    }
  }

  private wireVertex(c: Konva.Circle, i: number) {
    c.on('dragstart', () => this.session.begin())
    c.on('dragmove', () => {
      const m = this.session.doc.masks.find((mm) => mm.id === this.handlesMaskId)
      if (!m || !this.handlesNode) return
      m.points[i] = [Math.round(c.x()), Math.round(c.y())]
      const pts = this.handlesNode.points()
      pts[i * 2] = c.x()
      pts[i * 2 + 1] = c.y()
      this.handlesNode.points(pts)
      this.ctx.viewport.layerRef.batchDraw()
    })
    c.on('dragend', () => this.session.end())
    // Tap to select the vertex (it highlights); tap the selected vertex again
    // to delete it. The explicit path is the Remove-vertex button.
    c.on('click', () => {
      if (this.selectedVertex === i) this.removeSelectedVertex()
      else this.setSelectedVertex(i)
    })
  }

  private wireMidpoint(m: Konva.Circle) {
    m.on('dragstart', () => this.session.begin())
    m.on('dragend', () => {
      const doc = this.session.doc.masks.find((mm) => mm.id === this.handlesMaskId)
      const at = m.getAttr('insertAt') as number
      if (doc) doc.points.splice(at, 0, [Math.round(m.x()), Math.round(m.y())])
      this.session.end()
    })
  }

  private setSelectedVertex(i: number | null) {
    this.selectedVertex = i
    this.onVertexSelect?.(this.vertexSelection())
    for (const [idx, c] of this.vertexCircles) {
      c.fill(idx === i ? '#ef4444' : '#ffffff')
    }
    this.ctx.viewport.layerRef.batchDraw()
  }

  private vertexSelection() {
    const m = this.session.doc.masks.find((mm) => mm.id === this.handlesMaskId)
    return { index: this.selectedVertex, count: m?.points.length ?? 0 }
  }

  get hasSelectedVertex() {
    return this.selectedVertex !== null
  }

  // Remove the selected vertex (a polygon needs >= 3 points). Returns false if
  // nothing was removed so callers can fall back to deleting the annotation.
  removeSelectedVertex(): boolean {
    const m = this.session.doc.masks.find((mm) => mm.id === this.handlesMaskId)
    if (!m || this.selectedVertex === null || m.points.length <= 3) return false
    this.session.begin()
    m.points.splice(this.selectedVertex, 1)
    this.session.end() // onChange re-renders; handles rebuild via syncHandles
    return true
  }

  destroyHandles() {
    this.handlesGroup.destroyChildren()
    this.handlesMaskId = null
    this.handlesNode = null
    this.vertexCircles.clear()
    this.setSelectedVertex(null)
  }

  // Force a rebuild (e.g. after zoom, to keep handles screen-sized).
  rebuildHandles() {
    this.destroyHandles()
    this.syncHandles()
  }

  // Re-apply the selection after a re-render (nodes are rebuilt, ids stable).
  restore() {
    if (this.selectedIds.size === 0) return
    this.refresh()
  }

  // Drag wiring for boxes: live Konva drag, synced on dragend. Dragging one
  // selected annotation moves every selected annotation together.
  wireBox(rect: Konva.Rect) {
    rect.draggable(this._active)
    let startPos: { x: number; y: number }[] = []
    rect.on('dragstart', () => {
      this.session.begin()
      startPos = this.selectedNodes().map((n) => ({ x: n.x(), y: n.y() }))
    })
    rect.on('dragmove', () => this.shiftGroup(rect, startPos))
    rect.on('dragend', () => {
      this.commitGroup()
      this.session.end()
    })
  }

  // Drag wiring for masks: Konva moves the node; commit shifts stored points
  // by the delta and resets position (geometry lives in the points array).
  wireMask(node: Konva.Shape) {
    node.draggable(this._active)
    let startPos: { x: number; y: number }[] = []
    node.on('dragstart', () => {
      this.session.begin()
      startPos = this.selectedNodes().map((n) => ({ x: n.x(), y: n.y() }))
    })
    node.on('dragmove', () => this.shiftGroup(node, startPos))
    node.on('dragend', () => {
      this.commitGroup()
      this.session.end()
    })
  }

  // After a group drag: sync box positions to the doc and bake mask offsets
  // back into their stored points (reset node position to 0,0).
  private commitGroup() {
    for (const n of this.selectedNodes()) {
      if (n instanceof Konva.Rect) {
        this.sync(n)
      } else {
        const dx = n.x()
        const dy = n.y()
        if (dx || dy) {
          n.x(0)
          n.y(0)
          const m = this.session.doc.masks.find((m) => m.id === n.id())
          if (m) shiftMask(m, dx, dy)
        }
      }
    }
  }

  // Move every selected node by the dragged node's delta from its start position.
  private shiftGroup(dragged: Konva.Shape, startPos: { x: number; y: number }[]) {
    const idx = this.selectedNodes().findIndex((n) => n.id() === dragged.id())
    if (idx < 0 || !startPos[idx]) return
    const dx = dragged.x() - startPos[idx].x
    const dy = dragged.y() - startPos[idx].y
    this.selectedNodes().forEach((n, i) => {
      if (startPos[i]) n.position({ x: startPos[i].x + dx, y: startPos[i].y + dy })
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
    const nodes = this.selectedNodes()
    if (nodes.length === 0) return
    this.session.begin()
    for (const n of nodes) {
      n.setAttr('classId', classId)
      if (n.getParent() === this.ctx.boxesGroup) {
        n.fill(colorWithAlpha(classColor(this.ctx.store.classes, classId)))
        this.sync(n as Konva.Rect)
      } else {
        const m = this.session.doc.masks.find((m) => m.id === n.id())
        if (m) m.class_id = classId
      }
    }
    this.session.end() // onChange re-renders; main calls restore()
  }

  deleteSelected() {
    const ids = [...this.selectedIds]
    if (ids.length === 0) return
    this.session.begin()
    this.session.doc.boxes = this.session.doc.boxes.filter((b) => !ids.includes(b.id))
    this.session.doc.masks = this.session.doc.masks.filter((m) => !ids.includes(m.id))
    this.selectedIds = new Set()
    this.refresh()
    this.session.end()
  }

  onActivate() {
    this.enableDragging()
  }

  onDeactivate() {
    this.disableDragging()
    this.selectedIds = new Set()
    this.refresh()
  }

  // Make annotation nodes draggable (used by select AND marquee tools).
  enableDragging() {
    this._active = true
    this.tr.listening(true)
    this.ctx.boxesGroup.getChildren().forEach((n) => n.draggable(true))
    this.ctx.masksGroup.getChildren().forEach((n) => n.draggable(true))
  }

  disableDragging() {
    this._active = false
    this.tr.listening(false)
    this.ctx.boxesGroup.getChildren().forEach((n) => n.draggable(false))
    this.ctx.masksGroup.getChildren().forEach((n) => n.draggable(false))
  }
}

// Screen-space distance from a point to a rectangle (0 when inside).
function distToRect(p: Pt, rect: { x: number; y: number; width: number; height: number }): number {
  const dx = Math.max(rect.x - p.x, 0, p.x - (rect.x + rect.width))
  const dy = Math.max(rect.y - p.y, 0, p.y - (rect.y + rect.height))
  return Math.hypot(dx, dy)
}
