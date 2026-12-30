import {
  line,
  windowFor,
  anchors,
  axis,
  eta,
  short,
  stopName,
  title,
} from './transit.ts'
import type { Point, Settings, Vehicle, Result, Trip } from './transit.ts'
export type Screen = {
  id: string
  cfg: Settings
  data: Result
  page: number
  age: number
  clock: string
  menu?: string[]
  choice: number
  heading: string
  guide?: { trip: Trip; index: number; seq: number; gps: boolean }
  hint: string
}
export function draw(canvas: HTMLCanvasElement, s: Screen) {
  const c = canvas.getContext('2d')!
  const { id, cfg, data: r, guide: g } = s
  const [mode, key] = id.split(':')
  c.fillStyle = 'black'
  c.fillRect(0, 0, 576, 288)
  function ink(level = 1) {
    c.fillStyle = c.strokeStyle = 'rgb(0,' + Math.round(255 * level) + ',0)'
  }
  function text(
    value: string,
    x: number,
    y: number,
    size = 21,
    align: CanvasTextAlign = 'left',
    max = 545,
    level = 1,
    bold = false,
  ) {
    ink(level)
    c.font =
      (bold ? '700 ' : '500 ') +
      size +
      'px "Noto Sans CJK KR", "Apple SD Gothic Neo",sans-serif'
    c.textBaseline = 'middle'
    c.textAlign = align
    c.fillText(value, x, y, max)
  }
  function bar(x: number, end: number, y: number, w = 2, b = 0.55) {
    ink(b)
    c.fillRect(x, y - w / 2, end - x, w)
  }
  function circle(x: number, y: number, rad: number, fill: boolean) {
    c.beginPath()
    c.arc(x, y, rad, 0, Math.PI * 2)
    c.fillStyle = 'black'
    c.fill()
    ink(fill ? 1 : 0.76)
    c.lineWidth = 2
    fill ? c.fill() : c.stroke()
  }
  function route(
    stops: Point[],
    favorites: Point[],
    cars: Vehicle[],
    road?: [number, number],
    current?: number,
  ) {
    if (!stops.length) return
    const { x, road: range } = axis(stops, road)
    const X = (seq: number) => 24 + 528 * x(seq)
    const y = 119
    bar(24, 552, y, 3, 0.65)
    if (range) {
      const [a, b] = range.map((n) => 24 + 528 * n)
      bar(a, b, y, 8, 0.58)
      bar(a, b, y, 3, 0)
      text('경부고속도로', (a + b) / 2, 94, 16, 'center', b - a, 0.83)
    }
    const labels =
      favorites.length > 3 ? [favorites[0], favorites.at(-1)!] : favorites
    let previous = -100
    for (const p of stops) {
      const at = X(p.seq)
      if (favorites.includes(p)) {
        text('★', at, y - 1, 25, 'center', 26)
      } else if (
        at - previous >= 15 &&
        favorites.every((f) => Math.abs(at - X(f.seq)) > 14)
      )
        circle(at, y, 4, false)
      previous = at
    }
    labels.forEach((p, i) => {
      const gap = Math.min(
        ...labels
          .filter((q) => q !== p)
          .map((q) => Math.abs(X(q.seq) - X(p.seq))),
      )
      const xx = Math.max(90, Math.min(486, X(p.seq)))
      text(
        short(p.name),
        xx,
        gap < 160 && i % 2 ? 88 : 65,
        18,
        'center',
        168,
        1,
        true,
      )
    })
    const places: number[] = []
    for (const v of cars) {
      const at = X(v.seq)
      let j = 0
      while (places.some((p) => Math.abs(p - (at - j * 12)) < 10) && j < 5) j++
      const z = Math.max(8, at - j * 12)
      circle(z, y, 8, true)
      places.push(z)
      if (!range || z < 24 + 528 * range[0] || z > 24 + 528 * range[1]) {
        if (!places.slice(0, -1).some((p) => Math.abs(p - z) < 54))
          text(
            v.no.slice(-4),
            Math.min(545, Math.max(31, z)),
            148,
            16,
            'center',
            52,
          )
      }
    }
    if (current != null) {
      const cx = X(current)
      text('▼', cx, 96, 20, 'center')
      text('◆', cx, y, 26, 'center')
    }
  }
  const header = s.heading
  const age = s.age < 0 ? '--' : Math.min(999, s.age) + ''
  text(header, 13, 17, 20, 'left', 225, 1, true)
  text(s.clock, 288, 17, 19, 'center')
  text(
    (cfg.live ? '' : '예시  ') + '↻ ' + age + 'sec',
    562,
    17,
    18,
    'right',
    155,
    0.93,
  )
  bar(12, 564, 36, 1, 0.45)
  if (s.menu) {
    const start = Math.floor(s.choice / 5) * 5
    s.menu.slice(start, start + 5).forEach((v, i) => {
      const active = i + start === s.choice
      text(
        (active ? '▶    ' : '      ') + v,
        17,
        61 + i * 43,
        22,
        'left',
        530,
        active ? 1 : 0.66,
        active,
      )
    })
  } else if (g) {
    const l = g.trip.legs[g.index],
      a = l.stops,
      b = a.at(-1)!
    const road =
      l.label === '5005' && a[0].seq <= 30 && b.seq >= 44
        ? ([31, 43] as [number, number])
        : undefined
    route(a, [a[0], b], [], road, g.seq)
    const left = a.filter((p) => p.seq > g.seq).length
    text(
      l.label +
        '   ' +
        (l.dir ? l.dir + ' 방면' : '') +
        '    ' +
        (g.index + 1) +
        ' / ' +
        g.trip.legs.length,
      17,
      185,
      20,
      'left',
      305,
    )
    text(
      '현재  ' + short(a.findLast((p) => p.seq <= g.seq)!.name),
      558,
      185,
      18,
      'right',
      217,
    )
    text(
      (left === 0
        ? '도착  '
        : l.label === '도보'
          ? '이동  '
          : left === 1
            ? '다음 하차  '
            : '목적지  ') + short(b.name),
      17,
      226,
      25,
      'left',
      339,
      1,
      true,
    )
    text(
      (g.gps ? 'GPS · ' : '수동 · ') + left + '곳 남음',
      558,
      226,
      19,
      'right',
      210,
    )
  } else if (mode === 'track' && r.cars) {
    const l = line(key),
      stops = windowFor(l, cfg.pins),
      fav = anchors(l, cfg.pins)
    const cars = r.cars
      .filter((v) => v.seq >= stops[0].seq && v.seq <= stops.at(-1)!.seq)
      .sort((a, b) => a.seq - b.seq)
    route(stops, fav, cars, l.highway)
    const offset = (s.page % Math.max(1, Math.ceil(cars.length / 2))) * 2
    cars.slice(offset, offset + 2).forEach((v, i) => {
      const y = 183 + i * 41
      const next = fav.find((f) => f.seq >= v.seq)
      const n = stops.filter(
        (p) => p.seq > v.seq && p.seq <= Number(next?.seq),
      ).length
      text(v.no + '  ' + short(stopName(l, v.seq)), 16, y, 20, 'left', 240)
      text(
        [
          next ? short(next.name) + (n ? ' ' + n + '전' : ' 도착') : '통과',
          v.kind,
          v.seat != null ? v.seat + '석' : '',
        ]
          .join('  ')
          .trim(),
        559,
        y,
        19,
        'right',
        290,
      )
    })
    if (!cars.length) text('구간 내 차량 없음', 288, 198, 20, 'center')
  } else if (mode === 'arrive' && r.rows?.length) {
    const rows = r.rows,
      first = rows[0]
    const row = (v: typeof first, y: number, top = false) => {
      text(v.line, 16, y, top ? 29 : 21, 'left', 108, 1, top)
      text(
        (v.away != null ? v.away + '정거장  ' : '') +
          v.kind +
          (v.seat != null ? ' ' + v.seat + '석' : ''),
        129,
        y,
        top ? 22 : 18,
        'left',
        224,
        0.87,
      )
      text(eta(v), 559, y, top ? 28 : 21, 'right', 198, 1, top)
    }
    row(first, 81, true)
    for (let i = 0; i < 3; i++) bar(16 + i * 187, 184 + i * 187, 122, 2)
    const offset =
      1 + 3 * (s.page % Math.max(1, Math.ceil((rows.length - 1) / 3)))
    rows.slice(offset, offset + 3).forEach((v, i) => row(v, 151 + 37 * i))
  } else if (r.trips?.length) {
    const start = Math.floor(s.choice / 3) * 3
    r.trips.slice(start, start + 3).forEach((t, i) => {
      const a = i + start === s.choice
      const arrival = new Date(
        Date.now() + t.minutes * 60000,
      ).toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Seoul',
        hour: '2-digit',
        minute: '2-digit',
      })
      text(
        (a ? '▶  ' : '    ') +
          t.minutes +
          '분     ' +
          arrival +
          ' 도착     환승 ' +
          t.transfers +
          '회',
        16,
        61 + 68 * i,
        23,
        'left',
        540,
        a ? 1 : 0.7,
        a,
      )
      text(
        t.legs
          .map((l) =>
            l.label === '도보'
              ? l.label
              : l.label + ' ' + short(l.stops.at(-1)!.name),
          )
          .join(' → '),
        49,
        91 + 68 * i,
        17,
        'left',
        493,
        0.8,
      )
    })
  } else
    text(
      r.warning || (r.rows || r.trips ? '조회 결과 없음' : '조회 중…'),
      288,
      140,
      22,
      'center',
      535,
    )
  text(s.hint, 288, 266, 17, 'center', 550, 0.78)
  return [header, s.clock, (cfg.live ? '' : '예시  ') + '↻ ' + age + 'sec']
}
export function heading(id: string) {
  return id.startsWith('track:') ? line(id.split(':')[1]).name : title(id)
}
