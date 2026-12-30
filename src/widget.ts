import { trackingFavorites, trackingStopSequences } from './transit.ts'
import {
  entries,
  eta,
  parseEntryId,
  short,
  stopName,
  title,
  windowFor,
} from './transit.ts'
import type { Result, Settings } from './transit.ts'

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

export function widget(cfg: Settings, data: Result[], stamp: string) {
  const all = entries(cfg)
  const ids =
    cfg.widget === 'custom'
      ? cfg.custom.filter((id) => all.includes(id)).slice(0, 4)
      : all.includes(cfg.widget)
        ? [cfg.widget]
        : []

  if (!ids.length) {
    return {
      summary: stamp + '\n대중교통\n즐겨찾기를 추가하세요',
      detail:
        stamp + '\n대중교통 알리미\n휴대폰에서 대시보드 위젯 대상을 선택하세요',
    }
  }

  const panels = ids.map((id, i) => {
    const r = data[i] || {}
    const list = summaries(id, r, cfg)
    return {
      name: title(id, cfg),
      items: list.length ? list : [r.warning || '정보 없음'],
    }
  })

  function view(expanded: boolean) {
    const limit = expanded ? 26 : 15
    const body = panels.flatMap((p) => [
      p.name,
      ...p.items.slice(0, cfg.widget === 'custom' ? 1 : expanded ? 6 : 4),
    ])
    return [
      stamp,
      ...body
        .slice(0, 8)
        .map((t) => (t.length > limit ? t.slice(0, limit - 1) + '…' : t)),
    ].join('\n')
  }

  return { summary: view(false), detail: view(true) }
}
