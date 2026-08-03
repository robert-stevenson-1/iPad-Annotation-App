import './styles.css'
import { startRouter } from './router'
import { annotateView } from './views/annotate'
import { projectView } from './views/project'
import { projectsView } from './views/projects'

startRouter(document.getElementById('view')!, [
  { pattern: /^\/$/, params: [], view: projectsView },
  { pattern: /^\/p\/([^/]+)$/, params: ['slug'], view: projectView },
  { pattern: /^\/p\/([^/]+)\/annotate$/, params: ['slug'], view: annotateView },
])

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}
