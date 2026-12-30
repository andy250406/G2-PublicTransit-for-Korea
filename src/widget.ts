import { trackingFavorites, trackingStopSequences } from './transit.ts'
import {
  ordered,
  entries,
  eta,
  parseEntryId,
  short,
  stopName,
  title,
  windowFor,
} from './transit.ts'
import type { Arrival, Result, Settings } from './transit.ts'
import { widgetGraphic } from './widget-graphics.ts'

export function summaries(id: string, r: Result, cfg: Settings) {
  if (r.rows) {
    return r.rows.map((a) =>
      [a.line, a.away != null ? a.away + '전' : '', eta(a)]
        .filter(Boolean)
        .join(' '),
    )
  }
  if (r.trips) {
    return r.trips.map(
      (t) =>
        t.minutes +
        '분  ' +
        t.legs
          .filter((l) => l.label !== '도보')
          .map((l) => l.label)
          .join(' → '),
    )
  }
  if (r.cars) {
    const [, key] = parseEntryId(id)
    const fav = trackingFavorites(cfg).find((t) => t.id === key)
    const allStops = r.stops || []
    const focusSeqs = trackingStopSequences(fav, allStops)
    const s = windowFor(allStops, focusSeqs)
    const target = s.filter((p) => focusSeqs.includes(p.seq)).at(-1)
    const visible = s.length
      ? r.cars.filter((c) => c.seq >= s[0].seq && c.seq <= s.at(-1)!.seq)
      : r.cars
    return visible
      .slice()
      .sort((a, b) => b.seq - a.seq)
      .map(
        (c) =>
          c.no +
          ' ' +
          short(stopName(allStops, c.seq, c.stopName)) +
          (target && target.seq > c.seq
            ? ' · ' +
              s.filter((p) => p.seq > c.seq && p.seq <= target.seq).length +
              '전'
            : ''),
      )
  }
  return []
}

export type WidgetFace = {
  title: string
  time: string
  context: string
  primary: string
  value: string
  rows: string
  times: string
  footer: string
  graphics: string[]
}

export type WidgetResponse = {
  summary: string
  detail: string
  card: WidgetFace
  expanded: WidgetFace
}

function fit(text: string, width: number) {
  let remaining = width - 14
  let result = ''
  for (const ch of text) {
    remaining -= /[\x00-\x7f]/.test(ch) ? 11 : 20
    if (remaining < 0) return result + '…'
    result += ch
  }
  return result
}

function arrivalClock(row: Arrival, now: Date) {
  if (row.min == null) return ''
  if (row.min <= 1) return '곧 도착'
  return new Date(now.getTime() + row.min * 60000).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function widget(
  cfg: Settings,
  data: Result[],
  stamp: string,
  now = new Date(),
): WidgetResponse {
  const all = entries(cfg)
  const ids =
    cfg.widget === 'custom'
      ? cfg.custom.filter((id) => all.includes(id)).slice(0, 4)
      : all.includes(cfg.widget)
        ? [cfg.widget]
        : []
  const time = stamp.match(/\b\d{2}:\d{2}\b/)?.[0]
  const panels = ids.map((id, i) => {
    const r = data[i] || {}
    const lines = summaries(id, r, cfg)
    const [mode, key] = parseEntryId(id)
    const soonest = r.rows ? ordered(r.rows)[0] : undefined
    const latest = r.cars
      ? [...r.cars].sort((a, b) => b.seq - a.seq)[0]
      : undefined
    const googleFavorite =
      mode === 'trip' &&
      cfg.trips.some((t) => t.id === key && t.googleRank != null)
    const compactValue = soonest
      ? arrivalClock(soonest, now) || '시간 미정'
      : latest
        ? short(stopName(r.stops || [], latest.seq, latest.stopName), 5)
        : r.trips?.length
          ? r.trips[0].minutes + '분'
          : googleFavorite
            ? '저장 경로'
            : '정보 없음'
    return {
      name: title(id, cfg),
      items: lines.length ? lines : [r.warning || '정보 없음'],
      compactValue,
    }
  })

  function legacy(expanded: boolean) {
    const limit = expanded ? 26 : 15
    if (!panels.length) return stamp + '\n대중교통\n즐겨찾기를 추가하세요'
    return [
      stamp,
      ...panels
        .flatMap((p) => [
          p.name,
          ...p.items.slice(0, cfg.widget === 'custom' ? 1 : expanded ? 6 : 4),
        ])
        .slice(0, 8)
        .map((t) => (t.length > limit ? t.slice(0, limit - 1) + '…' : t)),
    ].join('\n')
  }

  function face(expanded: boolean): WidgetFace {
    const width = expanded ? 540 : 328
    const right = expanded ? 155 : 113
    const left = width - right - 8
    const graphWidth = expanded ? 400 : 328
    const result: WidgetFace = {
      title: '대중교통 알리미',
      time: time ? time + ' 기준' : '',
      context: '',
      primary: '',
      value: '',
      rows: '',
      times: '',
      footer: '',
      graphics: [],
    }
    const setRows = (rows: [string, string][]) => {
      result.rows = rows
        .slice(0, 3)
        .map(([item]) => fit(item, left))
        .join('\n')
      result.times = rows
        .slice(0, 3)
        .map(([, value]) => fit(value, right))
        .join('\n')
    }
    if (!ids.length) {
      result.context = '즐겨찾기를 추가하세요'
      result.rows = fit('휴대폰에서 위젯 대상을 선택하세요', left)
      return result
    }

    if (cfg.widget === 'custom') {
      result.title = expanded ? '사용자 지정 바로보기' : '바로보기'
      result.context = fit(panels[0].name, width)
      // Keep the first result with its title. The remaining items use one line each.
      result.primary = fit(panels[0].items[0], left)
      result.graphics = widgetGraphic(graphWidth)
      setRows(
        panels
          .slice(1, 4)
          .map((p) => [p.name, expanded ? p.items[0] : p.compactValue]),
      )
      return result
    }
    const [mode, key] = parseEntryId(ids[0])
    const payload = data[0] || {}
    result.title = fit(panels[0].name, left)
    result.graphics = widgetGraphic(graphWidth)

    if (mode === 'arrive') {
      result.context = '먼저 도착하는 차량'
      const rows = ordered(payload.rows || [])
      const label = (row: Arrival) =>
        [
          row.line,
          row.away != null ? row.away + '정거장 전' : '',
          expanded
            ? row.seat != null
              ? '잔여 ' + row.seat + '석'
              : row.kind
            : '',
        ]
          .filter(Boolean)
          .join(' · ')
      if (rows.length) {
        result.primary = fit(label(rows[0]), left)
        result.value = fit(arrivalClock(rows[0], now) || eta(rows[0]), right)
        setRows(
          rows
            .slice(1, 4)
            .map((row) => [label(row), arrivalClock(row, now) || eta(row)]),
        )
        result.footer =
          !expanded && rows[0].seat != null
            ? '예상 도착 시각 · 첫 차 잔여 ' + rows[0].seat + '석'
            : '예상 도착 시각'
      } else {
        result.primary = fit(payload.warning || '도착 예정 차량 없음', left)
      }
    } else if (mode === 'track') {
      const fav = trackingFavorites(cfg).find((track) => track.id === key)
      const allStops = payload.stops || []
      const anchors = trackingStopSequences(fav, allStops)
      const stops = windowFor(allStops, anchors)
      const first = stops[0]?.seq
      const last = stops.at(-1)?.seq
      const vehicles =
        first == null || last == null
          ? []
          : (payload.cars || []).filter(
              (car) => car.seq >= first && car.seq <= last,
            )
      const limits = stops.filter((stop) => anchors.includes(stop.seq))
      const highway: [number, number][] = []
      for (let i = 1; i < stops.length; i++) {
        const from = stops[i - 1].seq
        const to = stops[i].seq
        const pass = allStops.filter(
          (stop) => stop.isPass && stop.seq > from && stop.seq < to,
        )
        if (
          pass.length >= 2 &&
          pass.some((stop) => /고속도로|IC|JC|TG|요금소/i.test(stop.name))
        )
          highway.push([from, to])
      }
      if (stops.length) {
        result.context = fit(
          highway.length ? '실시간 위치 · 고속도로 포함' : '실시간 차량 위치',
          width,
        )
        result.primary = fit(
          limits.length ? '★ ' + limits[0].name : stops[0].name,
          left,
        )
        if (limits.length > 1)
          result.value = fit('★ ' + short(limits.at(-1)!.name, 6), right)
        result.graphics = widgetGraphic(graphWidth, {
          stops,
          anchors,
          vehicles,
          highway,
        })
        if (vehicles.length) {
          setRows(
            [...vehicles]
              .sort((a, b) => b.seq - a.seq)
              .slice(0, 3)
              .map((car) => [
                [car.no, stopName(allStops, car.seq, car.stopName)]
                  .filter(Boolean)
                  .join(' · '),
                car.seat != null ? '잔여 ' + car.seat + '석' : car.kind,
              ]),
          )
        } else result.rows = '표시 구간 차량 없음'
        result.footer = highway.length
          ? '이중선 고속도로 · 점 차량'
          : '★ 기준 정류장 · 점 차량'
      } else {
        result.primary = fit(payload.warning || '노선 정보 없음', left)
      }
    } else if (mode === 'trip') {
      const favorite = cfg.trips.find((trip) => trip.id === key)
      const trip = payload.trips?.[0]
      if (favorite?.googleRank != null) {
        result.context = fit(favorite.to.name, width)
        result.primary = '저장한 Google 경로'
        result.value = '경로 ' + (favorite.googleRank + 1)
        result.rows = fit('플러그인에서 경로 검색', left)
      } else if (trip) {
        result.context = fit(
          trip.legs.map((leg) => leg.label).join(' → '),
          width,
        )
        result.primary = '예상 ' + trip.minutes + '분'
        result.value = '환승 ' + trip.transfers + '회'
        setRows(
          trip.legs.map((leg) => [
            [leg.label, leg.stops.at(-1)?.name].filter(Boolean).join(' · '),
            leg.minutes + '분',
          ]),
        )
      } else result.rows = fit(payload.warning || '경로 정보 없음', width)
    }
    return result
  }

  return {
    summary: legacy(false),
    detail: legacy(true),
    card: face(false),
    expanded: face(true),
  }
}
