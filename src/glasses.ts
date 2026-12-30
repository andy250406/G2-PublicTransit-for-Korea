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
let sent: Uint8Array[] = []
let frameVersion = 0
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
      frameVersion++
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
      tap = setTimeout(() => input('pick'), 250)
    }
  })
  const saved = await b.getLocalStorage('preferences_v2')
  restore(saved)
}
export async function currentPosition(): Promise<{ lat: number; lon: number }> {
  if (bridge && 'flutter_inappwebview' in window) {
    const fix = await bridge.getAppLocation({
      accuracy: AppLocationAccuracy.High,
      timeoutMs: 10000,
    })
    if (fix && Number.isFinite(fix.latitude) && Number.isFinite(fix.longitude))
      return { lat: fix.latitude, lon: fix.longitude }
    throw Error('Even 앱의 위치 권한을 확인한 뒤 다시 시도하세요')
  }
  if (!navigator.geolocation)
    throw Error('이 환경에서 현재 위치를 확인할 수 없습니다')
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude }),
      () => reject(Error('브라우저의 위치 권한을 확인한 뒤 다시 시도하세요')),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 },
    ),
  )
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
let tileCanvas: HTMLCanvasElement | undefined

export async function display(
  canvas: HTMLCanvasElement,
  warn: (msg: string) => void,
  clockOnly = false,
) {
  if (!active || !bridge) return
  if (busy && clockOnly) return
  const version = ++frameVersion
  if (busy) {
    pending = () => {
      void display(canvas, warn).catch(() => warn('전송 오류'))
    }
    return
  }
  busy = true
  try {
    if (!tileCanvas) {
      tileCanvas = document.createElement('canvas')
      tileCanvas.width = 288
      tileCanvas.height = 144
    }
    const tile = tileCanvas
    const ctx = tile.getContext('2d', { willReadFrequently: true })!
    for (let i = 0; i < 4; i++) {
      if (!active || version !== frameVersion) break
      const x = (i % 2) * 288
      const y = 144 * Math.floor(i / 2)
      ctx.drawImage(canvas, x, y, 288, 144, 0, 0, 288, 144)
      const pixels = ctx.getImageData(0, 0, 288, 144)
      const intensity = new Uint8Array(288 * 144)
      for (let n = 0; n < intensity.length; n++) {
        // Compare the same 16 brightness levels that G2 displays.
        const offset = n * 4
        const value = Math.round(pixels.data[offset + 1] / 17) * 17
        intensity[n] = value
        pixels.data[offset] =
          pixels.data[offset + 1] =
          pixels.data[offset + 2] =
            value
      }
      if (sent[i] && intensity.every((value, n) => value === sent[i][n]))
        continue

      ctx.putImageData(pixels, 0, 0)
      const png = tile.toDataURL().split(',')[1]
      const ok = await bridge.updateImageRawData(
        new ImageRawDataUpdate({
          containerID: i + 2,
          containerName: 'tile' + i,
          imageData: Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
        }),
      )
      if (!active) break
      if (ok === ImageRawDataUpdateResult.success) sent[i] = intensity
      else warn('G2 전송 실패')
    }
  } finally {
    busy = false
    const next = pending
    pending = undefined
    next?.()
  }
}
