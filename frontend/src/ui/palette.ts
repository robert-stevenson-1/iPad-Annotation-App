import { ClassDef } from '../api'
import { Store } from '../state/store'

export function renderPalette(root: HTMLElement, store: Store, onSelect: (c: ClassDef) => void) {
  const el = root.querySelector<HTMLElement>('#palette')!
  el.innerHTML = ''
  for (const c of store.classes) {
    const b = document.createElement('button')
    b.className = 'class-btn'
    b.style.background = c.color
    b.dataset.id = String(c.id)
    b.title = `${c.name} (${c.hotkey})`
    const sw = document.createElement('span')
    sw.className = 'swatch'
    const label = document.createElement('span')
    label.textContent = c.name
    b.append(sw, label)
    b.addEventListener('click', () => onSelect(c))
    el.append(b)
  }
}

export function highlightActive(root: HTMLElement, store: Store) {
  const el = root.querySelector<HTMLElement>('#palette')!
  for (const b of el.querySelectorAll<HTMLButtonElement>('.class-btn')) {
    b.classList.toggle('active', b.dataset.id === String(store.activeClassId))
  }
}
