import { ClassDef, api } from '../api'
import { Store } from '../state/store'

const NEW_COLORS = ['#5856d6', '#ff9500', '#ff2d55', '#af52de', '#5ac8fa', '#8e8e93', '#ffcc00', '#30b0c7']

// Labels modal: add / remove / rename / recolor / drag-to-reorder classes.
// Order is the list order (palette + export follow it). Save PUTs the whole list.
// Scoped to `root` (the annotate view) so it never grabs nodes from other views.
export function initLabelsModal(
  root: HTMLElement,
  store: Store,
  slug: string,
  onSaved: (classes: ClassDef[]) => void,
) {
  const el = root.querySelector<HTMLElement>('#labels')!
  const list = root.querySelector<HTMLElement>('#labels-list')!
  const errorEl = root.querySelector<HTMLElement>('#labels-error')!
  const addBtn = root.querySelector<HTMLElement>('#labels-add')!
  const saveBtn = root.querySelector<HTMLElement>('#labels-save')!
  const cancelBtn = root.querySelector<HTMLElement>('#labels-cancel')!
  const closeBtn = root.querySelector<HTMLElement>('#labels-close')!
  const openBtn = root.querySelector<HTMLElement>('#labels-btn')!

  let labels: ClassDef[] = []
  let dragIndex: number | null = null

  function render() {
    list.innerHTML = ''
    labels.forEach((c, i) => {
      const row = document.createElement('div')
      row.className = 'label-row'
      row.dataset.index = String(i)

      const grip = document.createElement('span')
      grip.className = 'grip'
      grip.textContent = '⋮⋮'
      grip.title = 'Drag to reorder'
      row.append(grip)

      const color = document.createElement('input')
      color.type = 'color'
      color.className = 'color'
      color.value = c.color
      color.addEventListener('input', () => { c.color = color.value })
      row.append(color)

      const name = document.createElement('input')
      name.type = 'text'
      name.className = 'name'
      name.value = c.name
      name.placeholder = 'label name'
      name.addEventListener('input', () => { c.name = name.value })
      row.append(name)

      const hotkey = document.createElement('span')
      hotkey.className = 'hotkey'
      hotkey.textContent = c.hotkey ? `⌨${c.hotkey}` : ''
      row.append(hotkey)

      const del = document.createElement('button')
      del.className = 'del'
      del.textContent = '✕'
      del.title = 'Remove label'
      del.disabled = labels.length <= 1
      del.addEventListener('click', () => {
        if (labels.length <= 1) return
        labels.splice(i, 1)
        render()
      })
      row.append(del)

      grip.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return
        e.preventDefault()
        dragIndex = i
        grip.setPointerCapture(e.pointerId)
        row.classList.add('dragging')
      })
      grip.addEventListener('pointermove', (e) => {
        if (dragIndex === null) return
        const rows = [...list.querySelectorAll<HTMLElement>('.label-row')]
        let rawCount = 0
        for (const r of rows) {
          const rect = r.getBoundingClientRect()
          if (e.clientY > rect.top + rect.height / 2) rawCount++
          else break
        }
        let target = rawCount
        if (dragIndex < rawCount) target = rawCount - 1
        if (target === dragIndex) return
        const [moved] = labels.splice(dragIndex, 1)
        labels.splice(target, 0, moved)
        const rowEl = rows[dragIndex]
        const remaining = rows.length - 1
        if (target >= remaining) list.insertBefore(rowEl, null)
        else list.insertBefore(rowEl, rows[target])
        dragIndex = target
      })
      const endDrag = () => {
        if (dragIndex !== null) dragIndex = null
        list.querySelectorAll('.label-row.dragging').forEach((r) => r.classList.remove('dragging'))
      }
      grip.addEventListener('pointerup', endDrag)
      grip.addEventListener('pointercancel', endDrag)

      list.append(row)
    })
  }

  openBtn.addEventListener('click', () => {
    labels = store.classes.map((c) => ({ ...c }))
    errorEl.textContent = ''
    render()
    el.classList.add('open')
  })
  closeBtn.addEventListener('click', () => el.classList.remove('open'))
  cancelBtn.addEventListener('click', () => el.classList.remove('open'))
  addBtn.addEventListener('click', () => {
    const nextId = labels.reduce((m, c) => Math.max(m, c.id), -1) + 1
    labels.push({
      id: nextId,
      name: `label ${nextId}`,
      color: NEW_COLORS[labels.length % NEW_COLORS.length],
      hotkey: null,
    })
    render()
  })
  saveBtn.addEventListener('click', async () => {
    errorEl.textContent = ''
    try {
      const saved = await api.putClasses(slug, labels)
      onSaved(saved)
      el.classList.remove('open')
    } catch (e) {
      errorEl.textContent = (e as Error).message
    }
  })
}
