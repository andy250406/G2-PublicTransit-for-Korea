import { axis } from './transit.ts'
import type { Point, Vehicle } from './transit.ts'

const height = 32

// The Even widget runtime accepts base64 BMP per image container, up to 100×100.
function toBmp(pixels: Uint8Array, width: number): string {
  const stride = Math.ceil((width * 3) / 4) * 4
  const offset = 54
  const bytes = new Uint8Array(offset + stride * height)
  const header = new DataView(bytes.buffer)
  header.setUint16(0, 0x4d42, true)
  header.setUint32(2, bytes.length, true)
  header.setUint32(10, offset, true)
  header.setUint32(14, 40, true)
  header.setInt32(18, width, true)
  header.setInt32(22, height, true)
  header.setUint16(26, 1, true)
  header.setUint16(28, 24, true)
  header.setUint32(34, stride * height, true)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = pixels[y * width + x]
      const out = offset + (height - y - 1) * stride + x * 3
      bytes[out] = bytes[out + 1] = bytes[out + 2] = value
    }
  }
  return btoa(String.fromCharCode(...bytes))
}

type LineMap = {
  stops: Point[]
  anchors?: number[]
  vehicles?: Vehicle[]
  highway?: [number, number][]
}

export function widgetGraphic(width: number, map?: LineMap): string[] {
  const pixels = new Uint8Array(width * height)
  const pixel = (x: number, y: number, value: number) => {
    if (x >= 0 && x < width && y >= 0 && y < height)
      pixels[y * width + x] = value
  }
  const center = 16
  const line = map?.stops.length ? map : null
  for (let x = 7; x < width - 7; x++) pixel(x, center, line ? 142 : 96)
  if (line) {
    const { x: position } = axis(line.stops)
    const highways = line.highway ?? []
    const spans = highways.map(
      ([from, to]) => [position(from), position(to)] as const,
    )
    const extra = 0.5 / Math.max(1, spans.length)
    const xFor = (seq: number) => {
      const x = position(seq)
      const padding = spans.reduce(
        (sum, [from, to]) =>
          sum +
          (to > from
            ? extra * Math.max(0, Math.min(1, (x - from) / (to - from)))
            : 0),
        0,
      )
      return Math.round(
        7 + ((x + padding) / (1 + extra * spans.length)) * (width - 15),
      )
    }
    for (const [from, to] of highways) {
      for (let x = xFor(from); x <= xFor(to); x++) {
        pixel(x, center, 0)
        pixel(x, center - 2, 172)
        pixel(x, center + 2, 172)
      }
    }
    let previous = -99
    for (const stop of line.stops) {
      const x = xFor(stop.seq)
      const favorite = line.anchors?.includes(stop.seq)
      if (!favorite && x - previous < 10) continue
      for (let d = favorite ? -5 : -2; d <= (favorite ? 5 : 2); d++) {
        const h = favorite ? 5 - Math.abs(d) : 2
        for (let y = -h; y <= h; y++)
          pixel(x + d, center + y, favorite ? 255 : 155)
      }
      previous = x
    }
    const used = new Map<number, number>()
    for (const car of line.vehicles ?? []) {
      const x = xFor(car.seq)
      const count = used.get(x) ?? 0
      const y = 8 + Math.min(count, 2) * 8
      used.set(x, count + 1)
      for (let dx = -3; dx <= 3; dx++) {
        for (let dy = -3; dy <= 3; dy++) {
          if (dx * dx + dy * dy <= 10) pixel(x + dx, y + dy, 255)
        }
      }
      for (let at = y + 4; at < center; at++) pixel(x, at, 190)
    }
  }
  const stripe = width / 4
  return Array.from({ length: 4 }, (_, i) => {
    const tile = new Uint8Array(stripe * height)
    for (let y = 0; y < height; y++) {
      const start = y * width + i * stripe
      tile.set(pixels.subarray(start, start + stripe), y * stripe)
    }
    return toBmp(tile, stripe)
  })
}
