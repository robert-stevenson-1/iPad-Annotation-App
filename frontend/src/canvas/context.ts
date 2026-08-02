import Konva from 'konva'
import { ClassDef, ImageRecord } from '../api'
import { Store } from '../state/store'
import { Viewport } from './viewport'

export interface Pt {
  x: number
  y: number
}

// Shared handles handed to tools: the pan/zoom group, the annotation node group
// (geometry in image coords), the UI overlay group (previews, transformer) and
// app state.
export interface CanvasCtx {
  viewport: Viewport
  annotations: Konva.Group
  boxesGroup: Konva.Group
  masksGroup: Konva.Group
  ui: Konva.Group
  store: Store
}

export type { ClassDef, ImageRecord }
