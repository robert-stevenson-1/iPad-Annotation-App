import Konva from 'konva'

export function createStage(container: HTMLElement): Konva.Stage {
  const stage = new Konva.Stage({
    container: container as HTMLDivElement,
    width: container.clientWidth,
    height: container.clientHeight,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  })
  window.addEventListener('resize', () => {
    stage.width(container.clientWidth)
    stage.height(container.clientHeight)
  })
  return stage
}
