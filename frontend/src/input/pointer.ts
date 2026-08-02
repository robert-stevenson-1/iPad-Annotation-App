export interface RouterHandlers {
  penStart?: (p: { x: number; y: number }, pressure: number) => void
  penMove?: (p: { x: number; y: number }, coalesced: { x: number; y: number }[], pressures: number[]) => void
  penEnd?: () => void
  touchStart?: () => void
  touchChange?: (touches: { id: number; x: number; y: number }[], change: 'add' | 'move' | 'remove') => void
  // Return true to consume a touch (skip pan/zoom so Konva can edit the shape).
  beforeTouch?: (p: { x: number; y: number }) => boolean
}

export interface TouchPoint {
  id: number
  x: number
  y: number
}

// Routes native pointer events by pointerType: pen -> tools, touch -> navigation.
// Mouse is treated as pen so desktop testing works. Coalesced sub-frame points
// are exposed on penMove for smooth pressure strokes.
export class PointerRouter {
  private touches = new Map<number, { x: number; y: number }>()
  private penActive = false

  constructor(
    private el: HTMLElement,
    private h: RouterHandlers,
  ) {
    el.addEventListener('pointerdown', (e) => this.onDown(e))
    el.addEventListener('pointermove', (e) => this.onMove(e))
    el.addEventListener('pointerup', (e) => this.onEnd(e))
    el.addEventListener('pointercancel', (e) => this.onEnd(e))
  }

  private toLocal(e: PointerEvent): { x: number; y: number } {
    const r = this.el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  private onDown(e: PointerEvent) {
    if (e.pointerType === 'pen' || e.pointerType === 'mouse') {
      this.penActive = true
      this.h.penStart?.(this.toLocal(e), e.pressure)
      return
    }
    if (e.pointerType === 'touch') {
      const p = this.toLocal(e)
      if (this.h.beforeTouch?.(p)) return
      this.touches.set(e.pointerId, p)
      this.h.touchStart?.()
      this.h.touchChange?.(this.touchList(), 'add')
    }
  }

  private onMove(e: PointerEvent) {
    if (e.pointerType === 'pen' || e.pointerType === 'mouse') {
      if (!this.penActive) return
      const coalesced = (e.getCoalescedEvents?.() ?? [e]).map((c) => this.toLocal(c))
      const pressures = (e.getCoalescedEvents?.() ?? [e]).map((c) => c.pressure)
      this.h.penMove?.(this.toLocal(e), coalesced, pressures)
      return
    }
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, this.toLocal(e))
      this.h.touchChange?.(this.touchList(), 'move')
    }
  }

  private onEnd(e: PointerEvent) {
    if (e.pointerType === 'pen' || e.pointerType === 'mouse') {
      this.penActive = false
      this.h.penEnd?.()
      return
    }
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId)
      this.h.touchChange?.(this.touchList(), 'remove')
    }
  }

  private touchList(): TouchPoint[] {
    return [...this.touches.entries()].map(([id, p]) => ({ id, ...p }))
  }
}
