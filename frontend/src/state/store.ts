import { AnnotationDoc, ClassDef, ImageRecord } from '../api'

// Minimal app state. Tools will mutate `doc` here in later milestones.
export class Store {
  classes: ClassDef[] = []
  images: ImageRecord[] = []
  current: ImageRecord | null = null
  doc: AnnotationDoc | null = null
  activeClassId = 0
}
