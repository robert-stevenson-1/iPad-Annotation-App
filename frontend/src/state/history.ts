// Bounded snapshot history: push a copy of the document before each mutation;
// undo/redo swaps the current doc for a snapshot and triggers a rebuild.
export class History<T> {
  private past: T[] = []
  private future: T[] = []

  constructor(private cap = 100) {}

  push(state: T) {
    this.past.push(state)
    if (this.past.length > this.cap) this.past.shift()
    this.future = []
  }

  undo(current: T): T | null {
    const s = this.past.pop()
    if (s === undefined) return null
    this.future.push(current)
    return s
  }

  redo(current: T): T | null {
    const s = this.future.pop()
    if (s === undefined) return null
    this.past.push(current)
    return s
  }

  canUndo() {
    return this.past.length > 0
  }

  canRedo() {
    return this.future.length > 0
  }

  clear() {
    this.past = []
    this.future = []
  }
}
