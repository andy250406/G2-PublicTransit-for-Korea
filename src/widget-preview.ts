import layout from '../widget/layout.json'
import type { WidgetFace } from './widget.ts'

export function drawWidgetPreview(
  target: HTMLElement,
  variant: 'card' | 'expanded',
  face: WidgetFace | undefined,
  fallback: string,
) {
  target.replaceChildren()
  if (!face) {
    const text = document.createElement('p')
    text.className = 'widget-fallback'
    text.textContent = fallback
    target.append(text)
    return
  }

  const width = variant === 'card' ? 352 : 576
  const place = (
    el: HTMLElement,
    spec: {
      xPosition: number
      yPosition: number
      width: number
      height: number
    },
  ) => {
    el.style.left = (100 * spec.xPosition) / width + '%'
    el.style.top = (100 * spec.yPosition) / 288 + '%'
    el.style.width = (100 * spec.width) / width + '%'
    el.style.height = (100 * spec.height) / 288 + '%'
    target.append(el)
  }
  const { textObject, imageObject } = layout[variant]
  for (const box of textObject) {
    const key = box.containerName.slice(2) as Exclude<
      keyof WidgetFace,
      'graphics'
    >
    if (!face[key]) continue
    const el = document.createElement('span')
    el.className = 'widget-label widget-label-' + key
    el.textContent = face[key]
    el.style.fontSize = (20 * 100) / width + 'cqw'
    el.style.lineHeight = 28 / 20 + ''
    place(el, box)
  }
  for (const [index, image] of imageObject.entries()) {
    const bmp = face.graphics?.[index]
    if (!bmp || !/^[A-Za-z0-9+/]+=*$/.test(bmp)) continue
    const el = document.createElement('img')
    el.className = 'widget-graphic'
    el.alt = ''
    el.src = 'data:image/bmp;base64,' + bmp
    place(el, image)
  }
}
