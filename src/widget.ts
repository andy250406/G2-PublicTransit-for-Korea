import {
  title,
  eta,
  line,
  stopName,
  short,
  windowFor,
  anchors,
  entries,
} from './transit.ts'
import type { Settings, Result } from './transit.ts'
export function summaries(id: string, r: Result, cfg: Settings) {
  if (r.rows)
    return r.rows.map((a) =>
      [a.line, a.away != null ? a.away + '전' : '', eta(a)].join(' '),
    )
  if (r.trips)
    return r.trips.map(
      (t) =>
        t.minutes +
        '분  ' +
        t.legs
          .filter((l) => l.label !== '도보')
          .map((l) => l.label)
          .join(' → '),
    )
  if (r.cars) {
    const l = line(id.split(':')[1]),
      s = windowFor(l, cfg.pins),
      target = anchors(l, cfg.pins).at(-1)
    return r.cars
      .filter((c) => c.seq >= s[0].seq && c.seq <= s.at(-1)!.seq)
      .sort((a, b) => b.seq - a.seq)
      .map(
        (c) =>
          c.no +
          ' ' +
          short(stopName(l, c.seq)) +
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
  const ids = cfg.widget === 'custom' ? cfg.custom : [cfg.widget]
  const panels = ids
    .filter((id) => entries(cfg).includes(id))
    .map((id, i) => {
      const r = data[i] || {},
        list = summaries(id, r, cfg)
      return {
        name: title(id),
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
