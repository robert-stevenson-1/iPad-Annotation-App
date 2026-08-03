import Konva from 'konva'

export function createStage(container: HTMLElement): { stage: Konva.Stage; destroy: () => void } {
  const stage = new Konva.Stage({
    container: container as HTMLDivElement,
    width: container.clientWidth,
    height: container.clientHeight,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  })
  const onResize = () => {
    stage.width(container.clientWidth)
    stage.height(container.clientHeight)
  }
  window.addEventListener('resize', onResize)
  return {
    stage,
    destroy: () => {
      window.removeEventListener('resize', onResize)
      stage.destroy()
    },
  }
}
