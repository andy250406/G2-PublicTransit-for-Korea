import {
  TextContainerProperty,
  ImageContainerProperty,
  CreateStartUpPageContainer,
  ImageRawDataUpdate,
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

  // The HUD is rendered in the image tiles. The blank container only receives input.
  const textObject = [
    new TextContainerProperty({
      containerID: 1,
      containerName: 'input',
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 288,
      paddingLength: 0,
      borderWidth: 0,
      isEventCapture: 1,
      content: ' ',
      zOrderIndex: 1,
    }),
  ]
  const imageObject = [0, 1, 2, 3].map(
    (i) =>
      new ImageContainerProperty({
        containerID: i + 2,
        containerName: 'tile' + i,
        xPosition: (i % 2) * 288,
        yPosition: 144 * Math.floor(i / 2),
        width: 288,
        height: 144,
        zOrderIndex: i + 2,
      }),
  )
  bridge = b
  const result = await b.createStartUpPageContainer(
    new CreateStartUpPageContainer({
      containerTotalNum: 5,
      textObject,
      imageObject,
    }),
  )
  if (result !== 0) {
    ready('G2 미리보기 · 연결 대기')
    restore(await b.getLocalStorage('preferences_v2'))
    return
  }
  active = true
  ready('G2 연결됨')
  let tap: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = b.onEvenHubEvent((e) => {
    const types = [e.sysEvent, e.textEvent, e.listEvent]
      .filter((event) => event != null)
      .map((event) => event.eventType ?? E.CLICK_EVENT)
    const t = types.find((type) => type !== E.CLICK_EVENT) ?? types[0]
    if (t === E.DOUBLE_CLICK_EVENT) {
      clearTimeout(tap)
      if (active) input('back')
      return
    }
    if (t === E.SYSTEM_EXIT_EVENT || t === E.ABNORMAL_EXIT_EVENT) {
      clearTimeout(tap)
      active = false
      visible(false)
      unsubscribe()
      return
    }
    if (t === E.FOREGROUND_EXIT_EVENT || t === E.FOREGROUND_ENTER_EVENT) {
      clearTimeout(tap)
      active = t === E.FOREGROUND_ENTER_EVENT
      sent = []
      visible(active)
      return
    }
    if (!active) return
    if (t === E.LONG_PRESS_EVENT || t === E.LONG_PRESS_RELEASE_EVENT) {
      clearTimeout(tap)
      return
    }
    if (t === E.SCROLL_TOP_EVENT || t === E.SCROLL_BOTTOM_EVENT) {
      clearTimeout(tap)
      input(t === E.SCROLL_TOP_EVENT ? 'up' : 'down')
    }
    if (t === E.CLICK_EVENT) {
      clearTimeout(tap)
      tap = setTimeout(() => input('pick'), 350)
    }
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
  warn: (msg: string) => void,
) {
  if (!active || !bridge) return
  if (busy) {
    pending = () => {
      void display(canvas, warn).catch(() => warn('전송 오류'))
    }
    return
  }
  busy = true
  try {
    const tile = document.createElement('canvas')
    tile.width = 288
    tile.height = 144
    const ctx = tile.getContext('2d', { willReadFrequently: true })!
    const frame: string[] = []
    for (let i = 0; i < 4; i++) {
      ctx.drawImage(
        canvas,
        (i % 2) * 288,
        Math.floor(i / 2) * 144,
        288,
        144,
        0,
        0,
        288,
        144,
      )
      // Map green preview intensity to full grayscale before the SDK converts to 4 bits.
      const gray = ctx.getImageData(0, 0, 288, 144)
      for (let n = 0; n < gray.data.length; n += 4)
        gray.data[n] = gray.data[n + 2] = gray.data[n + 1]
      ctx.putImageData(gray, 0, 0)
      frame.push(tile.toDataURL().split(',')[1])
    }
    for (const [i, content] of frame.entries()) {
      if (sent[i] === content || !active) continue
      const ok =
        (await bridge.updateImageRawData(
          new ImageRawDataUpdate({
            containerID: i + 2,
            containerName: 'tile' + i,
            imageData: Uint8Array.from(atob(content), (c) => c.charCodeAt(0)),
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
