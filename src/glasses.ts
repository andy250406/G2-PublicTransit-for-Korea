import {
  TextContainerProperty,
  ImageContainerProperty,
  CreateStartUpPageContainer,
  ImageRawDataUpdate,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  OsEventTypeList as E,
  ImageRawDataUpdateResult,
  AppLocationAccuracy,
} from '@evenrealities/even_hub_sdk'
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
export type Action = 'up' | 'down' | 'pick' | 'back'
export let bridge: EvenAppBridge | undefined
let active = false,
  busy = false,
  pending: (() => void) | undefined
let sent: string[] = []
export async function connect(
  input: (a: Action) => void,
  ready: (s: string) => void,
  restore: (v: string) => void,
  visible: (a: boolean) => void,
) {
  const b = await waitForEvenAppBridge()

  const textObject = [0, 1, 2].map((i) => ({
    containerID: i + 1,
    containerName: 'head' + i,
    xPosition: [12, 239, 406][i],
    yPosition: 3,
    width: [221, 155, 170][i],
    height: 31,
    paddingLength: 0,
    borderWidth: 0,
    borderColor: 0,
    isEventCapture: i === 0 ? 1 : 0,
    content: '',
  }))
  const imageObject = [0, 1, 2, 3].map((i) => ({
    containerID: i + 4,
    containerName: 'tile' + i,
    xPosition: (i % 2) * 288,
    yPosition: 36 + 126 * Math.floor(i / 2),
    width: 288,
    height: 126,
  }))
  const result = await b.createStartUpPageContainer(
    new CreateStartUpPageContainer({
      containerTotalNum: 7,
      textObject: textObject.map((v) => new TextContainerProperty(v)),
      imageObject: imageObject.map((v) => new ImageContainerProperty(v)),
    }),
  )
  if (result !== 0) {
    ready('G2 미리보기 · 연결 대기')
    return
  }
  bridge = b
  active = true
  ready('G2 연결됨')
  let pressed = false
  const unsubscribe = b.onEvenHubEvent((e) => {
    const envelope = e.sysEvent || e.textEvent
    if (!envelope) return
    const t = envelope.eventType ?? E.CLICK_EVENT
    if (t === E.DOUBLE_CLICK_EVENT) {
      void b.shutDownPageContainer(1)
      return
    }
    if (t === E.SYSTEM_EXIT_EVENT || t === E.ABNORMAL_EXIT_EVENT) {
      active = false
      visible(false)
      unsubscribe()
      return
    }
    if (t === E.FOREGROUND_EXIT_EVENT || t === E.FOREGROUND_ENTER_EVENT) {
      active = t === E.FOREGROUND_ENTER_EVENT
      sent = []
      visible(active)
      return
    }
    if (t === E.LONG_PRESS_RELEASE_EVENT) {
      pressed = false
      return
    }
    if (t === E.LONG_PRESS_EVENT) {
      if (!pressed) input('back')
      pressed = true
      return
    }
    if (t === E.SCROLL_TOP_EVENT) input('up')
    if (t === E.SCROLL_BOTTOM_EVENT) input('down')
    if (t === E.CLICK_EVENT) input('pick')
  })
  const saved = await b.getLocalStorage('preferences_v2')
  restore(saved)
}
export async function location(callback: (a: number, b: number) => void) {
  if (!bridge) throw Error('G2 연결 필요')
  const b = bridge
  const stop = b.onAppLocationChanged((p) => {
    if ((p.accuracy ?? 0) < 130) callback(p.latitude, p.longitude)
  })
  if (
    !(await b.startAppLocationUpdates({
      accuracy: AppLocationAccuracy.High,
      intervalMs: 2500,
      distanceFilter: 10,
    }))
  ) {
    stop()
    throw Error('GPS 권한 확인')
  }
  return () => {
    stop()
    void b.stopAppLocationUpdates()
  }
}
export async function display(
  canvas: HTMLCanvasElement,
  heads: string[],
  warn: (msg: string) => void,
) {
  if (!active || !bridge) return
  if (busy) {
    pending = () => {
      void display(canvas, heads, warn).catch(() => warn('전송 오류'))
    }
    return
  }
  busy = true
  try {
    const tile = document.createElement('canvas')
    tile.width = 288
    tile.height = 126
    const ctx = tile.getContext('2d', { willReadFrequently: true })!
    const frame = [...heads]
    for (let i = 0; i < 4; i++) {
      ctx.drawImage(
        canvas,
        (i % 2) * 288,
        36 + Math.floor(i / 2) * 126,
        288,
        126,
        0,
        0,
        288,
        126,
      )
      // Map green preview intensity to full grayscale before the SDK converts to 4 bits.
      const gray = ctx.getImageData(0, 0, 288, 126)
      for (let n = 0; n < gray.data.length; n += 4)
        gray.data[n] = gray.data[n + 2] = gray.data[n + 1]
      ctx.putImageData(gray, 0, 0)
      frame.push(tile.toDataURL().split(',')[1])
    }
    for (const [i, content] of frame.entries()) {
      if (sent[i] === content || !active) continue
      const ok =
        i < 3
          ? await bridge.textContainerUpgrade(
              new TextContainerUpgrade({
                containerID: i + 1,
                containerName: 'head' + i,
                content,
              }),
            )
          : (await bridge.updateImageRawData(
              new ImageRawDataUpdate({
                containerID: i + 1,
                containerName: 'tile' + (i - 3),
                imageData: Uint8Array.from(atob(content), (c) =>
                  c.charCodeAt(0),
                ),
              }),
            )) === ImageRawDataUpdateResult.success
      if (ok) sent[i] = content
      else warn('G2 전송 실패')
    }
  } finally {
    busy = false
    const next = pending
    pending = undefined
    next?.()
  }
}
