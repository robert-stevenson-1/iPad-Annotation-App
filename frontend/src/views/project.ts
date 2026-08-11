import { api, ClassDef, ImageRecord, Progress, Project } from '../api'
import { navigate, View } from '../router'
import { Store } from '../state/store'
import { initLabelsModal } from '../ui/labels'

const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff']
const MAX_UPLOAD_MB = 100

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

const PROJECT_HTML = `
<div class="view-shell">
  <header>
    <button class="back" id="back-btn" title="Back to projects">← Projects</button>
    <h1 id="title"></h1>
    <span id="archived-badge" class="badge-archived" hidden>archived</span>
    <span class="spacer"></span>
    <button id="annotate-btn" class="primary">Annotate</button>
  </header>
  <main class="scroll">
    <div class="dash">
      <div class="cards">
        <div class="card" id="progress-card"><h2>Progress</h2></div>
        <div class="card" id="classes-card"><h2>Labels</h2></div>
      </div>
      <div class="actions">
        <button id="upload-btn">Upload</button>
        <button id="scan-btn">Scan</button>
        <button id="select-btn">Select</button>
        <button id="select-all-btn" hidden>Select all</button>
        <button id="delete-btn" class="danger" disabled hidden>Delete</button>
        <button id="export-btn">Export</button>
        <button id="download-btn">Download</button>
        <button id="labels-btn">Labels</button>
        <button id="settings-btn">Settings</button>
        <span class="spacer"></span>
        <select id="sort-by" title="Sort images">
          <option value="name">Name</option>
          <option value="modified">Modified</option>
        </select>
        <button id="sort-order" title="Toggle sort direction">↑</button>
        <span id="status">idle</span>
      </div>
      <input type="file" id="file-input" multiple hidden accept="image/*" />
      <div id="grid" class="image-grid"></div>
      <div id="settings" class="modal">
        <button class="close" id="settings-close">✕</button>
        <h2>Settings</h2>
        <label>Name</label>
        <input id="settings-name" type="text" />
        <div class="actions">
          <button id="settings-save" class="primary">Save name</button>
          <button id="settings-archive" class="danger">Archive</button>
          <button id="settings-delete" class="danger">Delete</button>
        </div>
        <div id="settings-error" class="modal-error"></div>
      </div>
      <div id="labels" class="modal">
        <button class="close" id="labels-close">✕</button>
        <h2>Labels</h2>
        <div id="labels-list"></div>
        <div class="actions">
          <button id="labels-add">+ Add label</button>
          <span class="spacer"></span>
          <button id="labels-cancel">Cancel</button>
          <button id="labels-save">Save</button>
        </div>
        <div id="labels-error" class="modal-error"></div>
      </div>
    </div>
  </main>
</div>
`

export const projectView: View = {
  mount(container: HTMLElement, params: { [k: string]: string }): void {
    const slug = params.slug!
    container.innerHTML = PROJECT_HTML

    const titleEl = container.querySelector<HTMLElement>('#title')!
    const archivedBadge = container.querySelector<HTMLElement>('#archived-badge')!
    const annotateBtn = container.querySelector<HTMLButtonElement>('#annotate-btn')!
    const statusEl = container.querySelector<HTMLElement>('#status')!
    const gridEl = container.querySelector<HTMLElement>('#grid')!
    const fileInput = container.querySelector<HTMLInputElement>('#file-input')!
    const progressCard = container.querySelector<HTMLElement>('#progress-card')!
    const classesCard = container.querySelector<HTMLElement>('#classes-card')!
    const settingsEl = container.querySelector<HTMLElement>('#settings')!

    let project: Project = { id: 0, slug, name: slug, owner: '', role: '', created: '', archived: false, yolo_url: null, sam_url: null, sam_model: null, image_count: 0, annotated_count: 0 }
    let selecting = false
    const selected = new Set<string>()
    let gridImages: ImageRecord[] = []
    const selectBtn = container.querySelector<HTMLButtonElement>('#select-btn')!
    const selectAllBtn = container.querySelector<HTMLButtonElement>('#select-all-btn')!
    const deleteBtn = container.querySelector<HTMLButtonElement>('#delete-btn')!
    const sortBy = container.querySelector<HTMLSelectElement>('#sort-by')!
    const sortOrderBtn = container.querySelector<HTMLButtonElement>('#sort-order')!
    let sortOrder: 'asc' | 'desc' = localStorage.getItem('annotate.sort.order') === 'desc' ? 'desc' : 'asc'
    sortBy.value = localStorage.getItem('annotate.sort.by') === 'modified' ? 'modified' : 'name'
    sortOrderBtn.textContent = sortOrder === 'asc' ? '↑' : '↓'

    function setStatus(text: string, kind?: 'saved' | 'unsaved' | 'error') {
      statusEl.textContent = text
      statusEl.className = kind ?? ''
    }

    function renderHeader() {
      titleEl.textContent = project.name
      archivedBadge.hidden = !project.archived
      annotateBtn.style.display = project.archived ? 'none' : ''
    }

    function renderGrid(images: ImageRecord[]) {
      gridEl.innerHTML = ''
      if (!images.length) {
        gridEl.innerHTML =
          '<div class="empty">No images yet — drag &amp; drop tiles here or use Upload.</div>'
        return
      }
      for (const rec of images) {
        const card = document.createElement('div')
        card.className = `image-card${selecting && selected.has(rec.image_id) ? ' selected' : ''}`
        card.innerHTML = `
          <img loading="lazy" src="${api.imageFileUrl(slug, rec.image_id)}" alt="" />
          <div class="meta">
            <div class="fn">${escapeHtml(rec.filename)}</div>
            <div class="sub"><span class="badge ${rec.status}">${rec.status}</span> · ${rec.box_count + rec.mask_count} annotations</div>
          </div>
        `
        card.addEventListener('click', () => {
          if (!selecting) {
            navigate(`/p/${slug}/annotate?img=${rec.image_id}`)
            return
          }
          if (selected.has(rec.image_id)) selected.delete(rec.image_id)
          else selected.add(rec.image_id)
          card.classList.toggle('selected', selected.has(rec.image_id))
          updateSelectUI()
        })
        gridEl.append(card)
      }
    }

    function updateSelectUI() {
      const n = selected.size
      deleteBtn.disabled = n === 0
      deleteBtn.textContent = n ? `Delete (${n})` : 'Delete'
      selectBtn.textContent = selecting ? 'Done' : 'Select'
      selectAllBtn.textContent = n === gridImages.length ? 'Deselect all' : 'Select all'
    }

    function renderProgress(p: Progress, classes: ClassDef[]) {
      const perClass = classes
        .map(
          (c) =>
            `<div class="row"><span class="k"><span class="swatch" style="background:${c.color}"></span>${escapeHtml(c.name)}</span><span>${p.per_class[String(c.id)] ?? 0}</span></div>`,
        )
        .join('')
      progressCard.innerHTML =
        `<h2>Progress</h2>` +
        `<div class="row"><span class="k">total</span><span>${p.total}</span></div>` +
        `<div class="row"><span class="k">annotated</span><span>${p.annotated}</span></div>` +
        `<div class="row"><span class="k">pending</span><span>${p.pending}</span></div>` +
        `<div class="row"><span class="k">skipped</span><span>${p.skipped}</span></div>` +
        `<div class="row"><span class="k">annotations/class</span><span></span></div>` +
        perClass
      classesCard.innerHTML =
        `<h2>Labels</h2>` +
        classes.map((c) => `<div class="row"><span class="k">${escapeHtml(c.name)}</span><span></span></div>`).join('')
    }

    const labelsStore = new Store()
    let labelsInitialized = false

    async function refresh() {
      try {
        const [p, images, progress, classes] = await Promise.all([
          api.getProject(slug),
          api.getImages(slug, undefined, sortBy.value as 'name' | 'modified', sortOrder),
          api.getProgress(slug),
          api.getClasses(slug),
        ])
        project = p
        renderHeader()
        gridImages = images
        renderGrid(images)
        renderProgress(progress, classes)
        labelsStore.classes = classes
        if (!labelsInitialized) {
          labelsInitialized = true
          initLabelsModal(container, labelsStore, slug, () => {
            void refresh()
            setStatus('labels saved', 'saved')
          })
        }
      } catch (e) {
        statusEl.textContent = `failed to load: ${(e as Error).message}`
        statusEl.className = 'error'
      }
    }

    // Uploads one file per request so failures are isolated and progress is per-file.
    async function upload(files: FileList | File[] | null) {
      const limit = MAX_UPLOAD_MB * 1024 * 1024
      const accepted = [...(files ?? [])].filter((f) =>
        IMAGE_EXTS.some((ext) => f.name.toLowerCase().endsWith(ext)),
      )
      const ok = accepted.filter((f) => f.size <= limit)
      const skipped = accepted.length - ok.length
      if (!ok.length) {
        setStatus(skipped ? `all ${skipped} file(s) over ${MAX_UPLOAD_MB} MB skipped` : 'no image files selected', 'error')
        return
      }
      if (skipped) setStatus(`${skipped} file(s) over ${MAX_UPLOAD_MB} MB skipped — uploading the rest`, 'error')
      let uploaded = 0
      let failed = 0
      for (let i = 0; i < ok.length; i++) {
        setStatus(`uploading ${i + 1}/${ok.length} (${ok[i].name})…`, 'unsaved')
        try {
          const r = await api.uploadImages(slug, [ok[i]])
          uploaded += r.uploaded
        } catch (e) {
          failed++
          setStatus(`upload of ${ok[i].name} failed: ${(e as Error).message}`, 'error')
        }
      }
      if (failed && !uploaded) {
        setStatus('upload failed', 'error')
      } else {
        setStatus(`uploaded ${uploaded} image${uploaded === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}`, failed ? 'error' : 'saved')
      }
      await refresh()
    }

    container.querySelector<HTMLElement>('#back-btn')!.addEventListener('click', () => navigate('/'))
    annotateBtn.addEventListener('click', () => navigate(`/p/${slug}/annotate`))
    container.querySelector<HTMLElement>('#upload-btn')!.addEventListener('click', () => fileInput.click())
    fileInput.addEventListener('change', () => {
      void upload(fileInput.files)
      fileInput.value = ''
    })
    ;['dragover', 'dragenter'].forEach((ev) =>
      gridEl.addEventListener(ev, (e) => {
        e.preventDefault()
        gridEl.classList.add('drop-target')
      }),
    )
    ;['dragleave', 'drop'].forEach((ev) =>
      gridEl.addEventListener(ev, (e) => {
        e.preventDefault()
        gridEl.classList.remove('drop-target')
      }),
    )
    gridEl.addEventListener('drop', (e) => void upload((e as DragEvent).dataTransfer?.files ?? null))

    container.querySelector<HTMLElement>('#scan-btn')!.addEventListener('click', async () => {
      setStatus('scanning…', 'unsaved')
      try {
        const r = await api.scanImages(slug)
        setStatus(`scan: ${r.total} images`, 'saved')
        await refresh()
      } catch (e) {
        setStatus(`scan failed: ${(e as Error).message}`, 'error')
      }
    })

    sortBy.addEventListener('change', () => {
      localStorage.setItem('annotate.sort.by', sortBy.value)
      void refresh()
    })
    sortOrderBtn.addEventListener('click', () => {
      sortOrder = sortOrder === 'asc' ? 'desc' : 'asc'
      localStorage.setItem('annotate.sort.order', sortOrder)
      sortOrderBtn.textContent = sortOrder === 'asc' ? '↑' : '↓'
      void refresh()
    })

    selectBtn.addEventListener('click', () => {
      selecting = !selecting
      if (!selecting) selected.clear()
      deleteBtn.hidden = !selecting
      selectAllBtn.hidden = !selecting
      updateSelectUI()
      renderGrid(gridImages)
    })

    selectAllBtn.addEventListener('click', () => {
      if (selected.size === gridImages.length) selected.clear()
      else gridImages.forEach((rec) => selected.add(rec.image_id))
      updateSelectUI()
      renderGrid(gridImages)
    })

    deleteBtn.addEventListener('click', async () => {
      const n = selected.size
      if (!n) return
      if (!window.confirm(`Delete ${n} image${n === 1 ? '' : 's'}? This cannot be undone.`)) return
      try {
        const r = await api.deleteImages(slug, [...selected])
        setStatus(`deleted ${r.deleted} image${r.deleted === 1 ? '' : 's'}`, 'saved')
      } catch (e) {
        setStatus(`delete failed: ${(e as Error).message}`, 'error')
      }
      selecting = false
      selected.clear()
      deleteBtn.hidden = true
      selectAllBtn.hidden = true
      updateSelectUI()
      await refresh()
    })

    container.querySelector<HTMLElement>('#export-btn')!.addEventListener('click', async () => {
      setStatus('exporting…', 'unsaved')
      try {
        const r = await api.exportData(slug)
        setStatus(`exported ${r.images} images (${r.coco_annotations} COCO, ${r.yolo_files} YOLO)`, 'saved')
      } catch (e) {
        setStatus(`export failed: ${(e as Error).message}`, 'error')
      }
    })

    container.querySelector<HTMLElement>('#download-btn')!.addEventListener('click', () => {
      setStatus('preparing zip…', 'unsaved')
      window.location.href = api.downloadDatasetUrl(slug)
    })

    // ---- settings modal ----
    container.querySelector<HTMLElement>('#settings-btn')!.addEventListener('click', () => {
      container.querySelector<HTMLInputElement>('#settings-name')!.value = project.name
      container.querySelector<HTMLElement>('#settings-archive')!.textContent = project.archived
        ? 'Unarchive'
        : 'Archive'
      container.querySelector<HTMLElement>('#settings-error')!.textContent = ''
      settingsEl.classList.add('open')
    })
    container.querySelector<HTMLElement>('#settings-close')!.addEventListener('click', () =>
      settingsEl.classList.remove('open'),
    )
    container.querySelector<HTMLElement>('#settings-save')!.addEventListener('click', async () => {
      const name = container.querySelector<HTMLInputElement>('#settings-name')!.value.trim()
      if (!name) return
      try {
        project = await api.updateProject(slug, { name })
        renderHeader()
        settingsEl.classList.remove('open')
      } catch (e) {
        container.querySelector<HTMLElement>('#settings-error')!.textContent = (e as Error).message
      }
    })
    container.querySelector<HTMLElement>('#settings-archive')!.addEventListener('click', async () => {
      try {
        project = await api.updateProject(slug, { archived: !project.archived })
        renderHeader()
        container.querySelector<HTMLElement>('#settings-archive')!.textContent = project.archived
          ? 'Unarchive'
          : 'Archive'
      } catch (e) {
        container.querySelector<HTMLElement>('#settings-error')!.textContent = (e as Error).message
      }
    })
    container.querySelector<HTMLElement>('#settings-delete')!.addEventListener('click', async () => {
      const errEl = container.querySelector<HTMLElement>('#settings-error')!
      if (!window.confirm(`Delete project "${project.name}" and all its images and annotations?`)) return
      try {
        await api.deleteProject(slug)
        navigate('/')
      } catch (e) {
        errEl.textContent = (e as Error).message
      }
    })

    void refresh()
  },
}
