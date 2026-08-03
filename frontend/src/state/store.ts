import { ClassDef, ImageRecord } from '../api'

// Minimal app state. The active image's document lives in Session, not here.
export class Store {
  classes: ClassDef[] = []
  images: ImageRecord[] = []
  current: ImageRecord | null = null
  activeClassId = 0
}
