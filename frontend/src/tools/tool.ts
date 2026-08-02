import { Pt } from '../canvas/context'

export interface Tool {
  name: string
  penStart?(p: Pt, pressure?: number): void
  penMove?(p: Pt, coalesced: Pt[], pressures?: number[]): void
  penEnd?(): void
  onActivate?(): void
  onDeactivate?(): void
}

export class ToolManager {
  private _active: Tool

  constructor(
    private tools: Record<string, Tool>,
    initial: string,
  ) {
    this._active = tools[initial]
    this._active.onActivate?.()
  }

  get active() {
    return this._active
  }

  set(name: string) {
    if (name === this._active.name) return
    this._active.onDeactivate?.()
    this._active = this.tools[name]
    this._active.onActivate?.()
  }
}
