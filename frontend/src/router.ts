export type RouteParams = Record<string, string>

export interface View {
  // mount returns an optional cleanup called before the next view renders.
  mount: (container: HTMLElement, params: RouteParams) => void | (() => void)
}

export interface Route {
  pattern: RegExp
  params: string[]
  view: View
}

let navigateTo: (path: string) => void = () => {}

export function navigate(path: string) {
  navigateTo(path)
}

export function startRouter(container: HTMLElement, routes: Route[]) {
  let cleanup: (() => void) | undefined

  function render() {
    cleanup?.()
    container.innerHTML = ''
    const path = location.pathname.length > 1 ? location.pathname.replace(/\/+$/, '') : '/'
    const route = routes.find((r) => r.pattern.test(path))
    if (!route) {
      container.innerHTML = '<div class="empty">Not found</div>'
      cleanup = undefined
      return
    }
    const m = path.match(route.pattern)!
    const params: RouteParams = {}
    route.params.forEach((p, i) => {
      params[p] = m[i + 1]
    })
    cleanup = route.view.mount(container, params) ?? undefined
  }

  navigateTo = (path: string) => {
    if (location.pathname === path) return
    history.pushState({}, '', path)
    render()
  }
  window.addEventListener('popstate', render)
  render()
}
