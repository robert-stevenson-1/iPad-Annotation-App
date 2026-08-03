import { api, Project } from '../api'
import { navigate, View } from '../router'

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

const PROJECTS_HTML = `
<div class="view-shell">
  <header>
    <h1>Projects</h1>
    <button id="new-project-btn">+ New project</button>
  </header>
  <main class="scroll">
    <div id="new-form">
      <form style="display:flex;gap:8px;flex:1">
        <input id="new-name" type="text" placeholder="Project name" autocomplete="off" />
        <button type="submit">Create</button>
      </form>
      <span id="new-error" class="modal-error"></span>
    </div>
    <div id="project-list"></div>
  </main>
</div>
`

export const projectsView: View = {
  mount(container: HTMLElement): void {
    container.innerHTML = PROJECTS_HTML
    const listEl = container.querySelector<HTMLElement>('#project-list')!
    const form = container.querySelector<HTMLElement>('#new-form')!
    const nameInput = container.querySelector<HTMLInputElement>('#new-name')!
    const errorEl = container.querySelector<HTMLElement>('#new-error')!
    const newBtn = container.querySelector<HTMLButtonElement>('#new-project-btn')!

    newBtn.addEventListener('click', () => {
      form.classList.toggle('open')
      if (form.classList.contains('open')) nameInput.focus()
    })

    form.querySelector('form')!.addEventListener('submit', async (e) => {
      e.preventDefault()
      const name = nameInput.value.trim()
      if (!name) return
      try {
        const p = await api.createProject({ name })
        navigate(`/p/${p.slug}`)
      } catch (err) {
        errorEl.textContent = (err as Error).message
      }
    })

    function render(projects: Project[]) {
      listEl.innerHTML = ''
      if (!projects.length) {
        listEl.innerHTML = '<div class="empty">No projects yet — create one to start annotating.</div>'
        return
      }
      for (const p of projects) {
        const pct = p.image_count ? Math.round((p.annotated_count / p.image_count) * 100) : 0
        const row = document.createElement('div')
        row.className = 'project-row'
        const meta = document.createElement('div')
        meta.className = 'meta'
        meta.innerHTML = `
          <div class="name">${escapeHtml(p.name)} ${p.archived ? '<span class="badge-archived">archived</span>' : ''}</div>
          <div class="sub">${p.image_count} images · ${p.annotated_count} annotated · ${pct}%</div>
          <div class="progress-bar"><div class="fill" style="width:${pct}%"></div></div>
        `
        const arrow = document.createElement('span')
        arrow.className = 'arrow'
        arrow.textContent = '›'
        row.append(meta, arrow)
        row.addEventListener('click', () => navigate(`/p/${p.slug}`))
        listEl.append(row)
      }
    }

    void (async () => {
      try {
        const projects = await api.listProjects()
        render(projects)
      } catch (e) {
        listEl.innerHTML = `<div class="empty">Failed to load projects: ${escapeHtml((e as Error).message)}</div>`
      }
    })()
  },
}
