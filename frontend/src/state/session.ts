import { AnnotationDoc, ImageRecord, api } from '../api'
import { History } from './history'

function emptyDoc(image: ImageRecord): AnnotationDoc {
  return {
    image_id: image.image_id,
    width: image.width,
    height: image.height,
    annotator: 'robert',
    status: 'pending',
    updated: null,
    boxes: [],
    masks: [],
  }
}

// One Session per loaded image. Owns the document, the undo history, dirty
// tracking and debounced auto-save. Tools mutate `doc` between begin()/end().
export class Session {
  doc: AnnotationDoc
  private history = new History<AnnotationDoc>()
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private _dirty = false
  onChange?: () => void
  onStatus?: (s: string) => void

  constructor(private slug: string, image: ImageRecord, existing: AnnotationDoc | null) {
    this.doc = existing ?? emptyDoc(image)
  }

  // Reset for a newly opened image (tools keep the same Session instance).
  load(image: ImageRecord, existing: AnnotationDoc | null) {
    this.doc = existing ?? emptyDoc(image)
    this.history.clear()
    this._dirty = false
    clearTimeout(this.saveTimer)
    this.onChange?.()
    this.onStatus?.('')
  }

  get dirty() {
    return this._dirty
  }

  begin() {
    this.history.push(structuredClone(this.doc))
  }

  end() {
    this._dirty = true
    this.onChange?.()
    this.scheduleSave(2000)
  }

  undo() {
    const s = this.history.undo(structuredClone(this.doc))
    if (s !== null) {
      this.doc = s
      this._dirty = true
      this.onChange?.()
      this.scheduleSave(1000)
    }
  }

  redo() {
    const s = this.history.redo(structuredClone(this.doc))
    if (s !== null) {
      this.doc = s
      this._dirty = true
      this.onChange?.()
      this.scheduleSave(1000)
    }
  }

  private scheduleSave(delay: number) {
    clearTimeout(this.saveTimer)
    this.onStatus?.('unsaved')
    this.saveTimer = setTimeout(() => this.save(), delay)
  }

  async save() {
    if (!this._dirty) return
    this.onStatus?.('saving…')
    try {
      this.doc.status =
        this.doc.boxes.length || this.doc.masks.length ? 'annotated' : 'pending'
      await api.putAnnotation(this.slug, this.doc)
      this._dirty = false
      this.onStatus?.('saved')
    } catch (e) {
      this.onStatus?.(`save failed: ${(e as Error).message}`)
    }
  }

  canUndo() {
    return this.history.canUndo()
  }

  canRedo() {
    return this.history.canRedo()
  }
}
