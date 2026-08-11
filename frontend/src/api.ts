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

export interface Project {
  id: number
  slug: string
  name: string
  owner: string
  role: string
  created: string
  archived: boolean
  yolo_url: string | null
  sam_url: string | null
  sam_model: string | null
  image_count: number
  annotated_count: number
}

export interface ExportSummary {
  images: number
  coco_annotations: number
  yolo_files: number
}

export interface PredictionBox {
  class_id: number
  conf: number
  x: number
  y: number
  w: number
  h: number
}

export interface PredictionMask {
  class_id: number
  conf: number
  points: number[][]
}

export interface PredictionResult {
  boxes: PredictionBox[]
  masks: PredictionMask[]
  unmapped: string[]
}

export interface SegmentPrompt {
  class_id: number
  box?: [number, number, number, number]
  points?: [number, number][]
  point_labels?: number[]
  model?: string
}

export interface SamModelInfo {
  key: string
  id: string
}

export interface SamModelsResponse {
  models: SamModelInfo[]
  active: { key: string; id: string } | null
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}))
    throw new Error((detail as { detail?: string }).detail ?? `${res.status} ${res.statusText}`)
  }
  return res.json() as Promise<T>
}

export const api = {
  // ---- projects ----
  listProjects: (includeArchived = false) =>
    fetch(`/api/projects${includeArchived ? '?include_archived=true' : ''}`).then((r) =>
      json<Project[]>(r),
    ),
  createProject: (body: { name: string; slug?: string }) =>
    fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<Project>(r)),
  getProject: (slug: string) => fetch(`/api/projects/${slug}`).then((r) => json<Project>(r)),
  updateProject: (slug: string, body: { name?: string; archived?: boolean; yolo_url?: string; sam_url?: string; sam_model?: string }) =>
    fetch(`/api/projects/${slug}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<Project>(r)),
  deleteProject: (slug: string) =>
    fetch(`/api/projects/${slug}`, { method: 'DELETE' }).then((r) => json<{ ok: boolean }>(r)),
  uploadImages: (slug: string, files: File[]) => {
    const fd = new FormData()
    for (const f of files) fd.append('files', f)
    return fetch(`/api/projects/${slug}/upload`, { method: 'POST', body: fd }).then((r) =>
      json<{ uploaded: number }>(r),
    )
  },

  // ---- project-scoped dataset/annotations ----
  getClasses: (slug: string) =>
    fetch(`/api/projects/${slug}/classes`).then((r) => json<ClassDef[]>(r)),
  putClasses: (slug: string, classes: ClassDef[]) =>
    fetch(`/api/projects/${slug}/classes`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(classes),
    }).then((r) => json<ClassDef[]>(r)),
  getImages: (slug: string, status?: ImageStatus, sortBy?: 'name' | 'modified', sortOrder?: 'asc' | 'desc') => {
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (sortBy) params.set('sort_by', sortBy)
    if (sortOrder) params.set('sort_order', sortOrder)
    const qs = params.toString()
    return fetch(`/api/projects/${slug}/images${qs ? `?${qs}` : ''}`).then((r) =>
      json<ImageRecord[]>(r),
    )
  },
  scanImages: (slug: string) =>
    fetch(`/api/projects/${slug}/images/scan`, { method: 'POST' }).then((r) =>
      json<{ total: number }>(r),
    ),
  deleteImages: (slug: string, imageIds: string[]) =>
    fetch(`/api/projects/${slug}/images/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_ids: imageIds }),
    }).then((r) => json<{ deleted: number }>(r)),
  exportData: (slug: string) =>
    fetch(`/api/projects/${slug}/export`, { method: 'POST' }).then((r) =>
      json<ExportSummary>(r),
    ),
  predict: (slug: string, imageId: string) =>
    fetch(`/api/projects/${slug}/predict/${imageId}`, { method: 'POST' }).then((r) =>
      json<PredictionResult>(r),
    ),
  segmentImage: (slug: string, imageId: string, body: SegmentPrompt) =>
    fetch(`/api/projects/${slug}/segment/${imageId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<PredictionResult>(r)),
  getSamModels: (slug: string) =>
    fetch(`/api/projects/${slug}/segment/models`).then((r) => json<SamModelsResponse>(r)),
  loadSamModel: (slug: string, model: string) =>
    fetch(`/api/projects/${slug}/segment/models/load`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    }).then((r) => json<{ ok: boolean; active: { key: string; id: string } }>(r)),
  getProgress: (slug: string) =>
    fetch(`/api/projects/${slug}/progress`).then((r) => json<Progress>(r)),
  getAnnotation: (slug: string, imageId: string) =>
    fetch(`/api/projects/${slug}/annotations/${imageId}`).then((r) =>
      r.status === 404 ? null : json<AnnotationDoc>(r),
    ),
  putAnnotation: (slug: string, doc: AnnotationDoc) =>
    fetch(`/api/projects/${slug}/annotations/${doc.image_id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    }).then((r) => json<AnnotationDoc>(r)),
  imageFileUrl: (slug: string, imageId: string) => `/api/projects/${slug}/images/${imageId}/file`,
  downloadDatasetUrl: (slug: string) => `/api/projects/${slug}/export/download`,
}
