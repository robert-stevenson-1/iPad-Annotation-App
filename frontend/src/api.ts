export interface Box {
  id: string
  class_id: number
  x: number
  y: number
  w: number
  h: number
}

export interface Mask {
  id: string
  class_id: number
  type: 'brush' | 'polygon'
  points: number[][]
}

export type ImageStatus = 'pending' | 'annotated' | 'skipped'

export interface AnnotationDoc {
  image_id: string
  width: number
  height: number
  annotator: string
  status: ImageStatus
  updated: string | null
  boxes: Box[]
  masks: Mask[]
}

export interface ImageRecord {
  image_id: string
  filename: string
  width: number
  height: number
  status: ImageStatus
  annotator: string
  updated: string | null
  box_count: number
  mask_count: number
}

export interface ClassDef {
  id: number
  name: string
  color: string
  hotkey: string | null
}

export interface Progress {
  total: number
  pending: number
  annotated: number
  skipped: number
  per_class: Record<string, number>
}

export interface ExportSummary {
  images: number
  coco_annotations: number
  yolo_files: number
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}))
    throw new Error((detail as { detail?: string }).detail ?? `${res.status} ${res.statusText}`)
  }
  return res.json() as Promise<T>
}

export const api = {
  getClasses: () => fetch('/api/classes').then((r) => json<ClassDef[]>(r)),
  putClasses: (classes: ClassDef[]) =>
    fetch('/api/classes', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(classes),
    }).then((r) => json<ClassDef[]>(r)),
  getImages: (status?: ImageStatus) =>
    fetch(`/api/images${status ? `?status=${status}` : ''}`).then((r) => json<ImageRecord[]>(r)),
  scanImages: () =>
    fetch('/api/images/scan', { method: 'POST' }).then((r) => json<{ total: number }>(r)),
  exportData: () => fetch('/api/export', { method: 'POST' }).then((r) => json<ExportSummary>(r)),
  getProgress: () => fetch('/api/progress').then((r) => json<Progress>(r)),
  getAnnotation: (imageId: string) =>
    fetch(`/api/annotations/${imageId}`).then((r) =>
      r.status === 404 ? null : json<AnnotationDoc>(r),
    ),
  putAnnotation: (doc: AnnotationDoc) =>
    fetch(`/api/annotations/${doc.image_id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    }).then((r) => json<AnnotationDoc>(r)),
  imageFileUrl: (imageId: string) => `/api/images/${imageId}/file`,
}
