import { trackingFavorites, trackingStopSequences } from './transit.ts'
import {
  axis,
  defaultFonts,
  eta,
  parseEntryId,
  short,
  stopName,
  title,
  windowFor,
} from './transit.ts'
import type { Point, Result, Settings, Trip, Vehicle } from './transit.ts'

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
  savedJourney?: boolean
}

export function draw(canvas: HTMLCanvasElement, s: Screen) {
  const c = canvas.getContext('2d')!
  const { id, cfg, data: r, guide: g } = s
  const [mode, key] = parseEntryId(id)
  const f = { ...defaultFonts, ...cfg.fonts }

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
      'px "Noto Sans CJK KR", "Apple SD Gothic Neo", sans-serif'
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
    current?: number,
  ) {
    if (!stops.length) return
    const { x } = axis(stops)
    const X = (seq: number) => 24 + 528 * x(seq)
    const y = 119
    bar(24, 552, y, 3, 0.65)

    const labels =
      favorites.length > 3
        ? [favorites[0], favorites.at(-1)!]
        : favorites.length
          ? favorites
          : [stops[0], stops.at(-1)!].filter(Boolean)

    let previous = -100
    for (const p of stops) {
      const at = X(p.seq)
      if (favorites.includes(p)) {
        text('★', at, y - 1, Math.max(20, f.trackLabel + 6), 'center', 28)
      } else if (
        at - previous >= 15 &&
        favorites.every((fav) => Math.abs(at - X(fav.seq)) > 14)
      ) {
        circle(at, y, 4, false)
      }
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
        f.trackLabel,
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
      if (!places.slice(0, -1).some((p) => Math.abs(p - z) < 54)) {
        text(
          v.no.slice(-4),
          Math.min(545, Math.max(31, z)),
          148,
          Math.max(13, f.trackLabel - 2),
          'center',
          56,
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
  text(header, 13, 17, f.header, 'left', 225, 1, true)
  text(s.clock, 288, 17, Math.max(14, f.header - 1), 'center')
  text(
    '↻ ' + age + 'sec',
    570,
    17,
    Math.max(13, f.header - 2),
    'right',
    155,
    0.93,
  )
  bar(12, 564, 36, 1, 0.45)

  if (s.menu) {
    const start = Math.floor(s.choice / 5) * 5
    s.menu.slice(start, start + 5).forEach((v, i) => {
      const y = 66 + i * 46
      if (i + start === s.choice) {
        text('▶', 17, y, f.menuItem, 'left', 24, 1, false)
      }
      text(v, 46, y, f.menuItem, 'left', 514, 0.95, false)
    })
  } else if (g) {
    const l = g.trip.legs[g.index]
    const a = l.stops
    const b = a.at(-1)!
    const googleTrip = g.trip.googleRank != null
    if (googleTrip) {
      text(
        l.label + ' · ' + (g.index + 1) + ' / ' + g.trip.legs.length,
        17,
        70,
        f.tripMain,
      )
      text(
        short(a[0].name, 22) + ' → ' + short(b.name, 22),
        17,
        107,
        f.tripSub + 3,
      )
      if (l.dir) text(l.dir, 17, 141, f.tripSub, 'left', 540)
    } else {
      route(a, [a[0], b], [], g.seq)
    }
    const left = a.filter((p) => p.seq > g.seq).length
    if (!googleTrip)
      text(
        l.label +
          '   ' +
          (l.dir ? l.dir + (l.label === '도보' ? '' : ' 방면') : '') +
          '    ' +
          (g.index + 1) +
          ' / ' +
          g.trip.legs.length,
        17,
        185,
        f.tripSub + 2,
        'left',
        305,
      )
    text(
      (googleTrip && l.label !== '도보' ? '승차  ' : '현재  ') +
        short(a.findLast((p) => p.seq <= g.seq)?.name || a[0].name),
      558,
      185,
      f.tripSub,
      'right',
      217,
    )
    text(
      (left === 0
        ? '도착  '
        : l.label === '도보'
          ? '이동  '
          : googleTrip || left === 1
            ? '하차  '
            : '목적지  ') + short(b.name),
      17,
      226,
      f.tripMain + 2,
      'left',
      339,
      1,
      true,
    )
    text(
      googleTrip
        ? (g.gps ? 'GPS · ' : '') + l.minutes + '분'
        : (g.gps ? 'GPS · ' : '수동 · ') + left + '곳 남음',
      558,
      226,
      f.tripSub + 1,
      'right',
      210,
    )
  } else if (mode === 'track' && r.cars) {
    const favTrack = trackingFavorites(cfg).find((t) => t.id === key)
    const allStops = r.stops || []
    const focusSeqs = trackingStopSequences(favTrack, allStops)
    const stops = windowFor(allStops, focusSeqs)
    const favStops = stops.filter((p) => focusSeqs.includes(p.seq))
    const cars = stops.length
      ? r.cars
          .filter((v) => v.seq >= stops[0].seq && v.seq <= stops.at(-1)!.seq)
          .sort((a, b) => a.seq - b.seq)
      : r.cars.slice().sort((a, b) => a.seq - b.seq)

    route(stops, favStops, cars)
    const offset = (s.page % Math.max(1, Math.ceil(cars.length / 2))) * 2
    cars.slice(offset, offset + 2).forEach((v, i) => {
      const y = 183 + i * 41
      const next = favStops.find((fs) => fs.seq >= v.seq)
      const n = stops.filter(
        (p) => p.seq > v.seq && p.seq <= Number(next?.seq),
      ).length
      text(
        v.no + '  ' + short(stopName(allStops, v.seq, v.stopName)),
        16,
        y,
        f.trackList,
        'left',
        250,
      )
      text(
        [
          next ? short(next.name) + (n ? ' ' + n + '전' : ' 도착') : '',
          v.kind,
          v.seat != null ? v.seat + '석' : '',
        ]
          .filter(Boolean)
          .join('  '),
        559,
        y,
        Math.max(14, f.trackList - 1),
        'right',
        280,
      )
    })
    if (!cars.length)
      text('구간 내 운행 차량 없음', 288, 198, f.trackList, 'center')
  } else if (mode === 'arrive' && r.rows?.length) {
    const rows = r.rows
    const first = rows[0]
    const row = (v: typeof first, y: number, top = false) => {
      const sz = top ? f.arriveMain : f.arriveSub
      text(v.line, 16, y, sz, 'left', 120, 1, top)
      text(
        [
          v.away != null ? v.away + '정거장' : '',
          v.kind,
          v.seat != null ? v.seat + '석' : '',
        ]
          .filter(Boolean)
          .join(' '),
        142,
        y,
        Math.max(14, sz - (top ? 6 : 2)),
        'left',
        215,
        0.87,
      )
      text(eta(v), 559, y, sz, 'right', 195, 1, top)
    }
    row(first, 81, true)
    for (let i = 0; i < 3; i++) bar(16 + i * 187, 184 + i * 187, 122, 2)
    const offset =
      1 + 3 * (s.page % Math.max(1, Math.ceil((rows.length - 1) / 3)))
    rows.slice(offset, offset + 3).forEach((v, i) => row(v, 156 + 42 * i))
  } else if (r.trips?.length) {
    const start = Math.floor(s.choice / 3) * 3
    const isRail = (label: string) =>
      /호선|선$|GTX|철도|신분당|수인분당|경의중앙|경춘|우이신설|신림|김포골드|에버라인|서해/i.test(
        label,
      )
    r.trips.slice(start, start + 3).forEach((t, i) => {
      let busCount = 0
      let railCount = 0
      for (const l of t.legs) {
        if (l.label === '도보') continue
        if (isRail(l.label)) railCount++
        else busCount++
      }
      const modeSummary =
        [
          busCount ? '버스 ' + busCount + '번' : '',
          railCount ? '지하철 ' + railCount + '번' : '',
        ]
          .filter(Boolean)
          .join('+') || '도보'
      const y = 66 + 74 * i
      if (i + start === s.choice) {
        text('▶', 16, y, f.tripMain, 'left', 24, 1, false)
      }
      text(
        t.minutes +
          '분 | ' +
          modeSummary +
          '   환승 ' +
          t.transfers +
          '회',
        46,
        y,
        f.tripMain,
        'left',
        514,
        0.95,
        false,
      )
      text(
        t.legs
          .map((l) =>
            l.label === '도보'
              ? l.label
              : l.label + ' ' + short(l.stops.at(-1)?.name || ''),
          )
          .join(' → '),
        46,
        y + 32,
        f.tripSub,
        'left',
        514,
        0.8,
      )
    })
  } else {
    text(
      r.warning ||
        (id
          ? r.rows || r.trips
            ? '조회 결과 없음'
            : '조회 중…'
          : '아래 검색에서 즐겨찾기를 추가하세요'),
      288,
      152,
      20,
      'center',
      535,
    )
  }
}

export function heading(id: string, cfg: Settings) {
  if (!id) return '대중교통'
  const [mode, key] = parseEntryId(id)
  if (mode === 'track') {
    const t = trackingFavorites(cfg).find((x) => x.id === key)
    return t ? t.routeName : key
  }
  return title(id, cfg)
}
