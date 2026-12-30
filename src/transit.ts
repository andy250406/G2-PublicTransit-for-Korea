import { dongjak, pass } from './stations.ts'

export type Point = {
  name: string
  seq: number
  lat?: number
  lon?: number
  station?: string
}
export type Line = {
  id: string
  name: string
  dir: string
  stops: Point[]
  rail?: string
  highway?: [number, number]
}
export type Vehicle = {
  seq: number
  no: string
  kind: string
  seat?: number
  observed?: string
}
export type Arrival = Vehicle & { line: string; away?: number; min?: number }
export type Leg = {
  label: string
  stops: Point[]
  minutes: number
  dir?: string
}
export type Trip = { minutes: number; legs: Leg[]; transfers: number }
export type Result = {
  cars?: Vehicle[]
  rows?: Arrival[]
  trips?: Trip[]
  warning?: string
}
export type Settings = {
  pins: string[]
  routes: string[]
  custom: string[]
  widget: string
  start: boolean
  alert: boolean
  live: boolean
}
export const modes = {
  arrive: '도착정보',
  track: '실시간 위치',
  trip: '길안내',
  custom: '바로보기',
}
export type Mode = keyof typeof modes
const points = (names: string[], first = 1) =>
  names.map((name, i) => ({ name, seq: i + first }))
const express = (from: number, to: number, names: Record<number, string>) => {
  const stops: Point[] = []
  for (let seq = from; seq <= to; seq++)
    if (names[seq])
      stops.push({
        name: names[seq],
        seq,
        station: (
          { 12: '228000749', 55: '101000026' } as Record<number, string>
        )[seq],
      })
  return stops
}
// 경기 노선은 주요 지점만 내장. 연결 시 TOPIS 순번으로 전체 정류장을 받는다.
export const lines: Line[] = [
  { id: 'dj', name: '동작13', dir: '대방역', stops: points(dongjak) },
  {
    id: 'gg',
    name: '5005',
    dir: '서울역',
    highway: [31, 43],
    stops: express(1, 53, {
      11: '명지대입구',
      12: '역북초',
      13: '용인시청',
      29: '기흥역',
      30: '신갈',
      44: '순천향대학병원',
      47: '남대문세무서',
      48: '명동입구',
      50: '서울역',
    }),
  },
  {
    id: 'back',
    name: '5005',
    dir: '용인',
    highway: [64, 76],
    stops: express(54, 85, {
      55: '숭례문',
      58: '명동역',
      59: '백병원',
      63: '순천향대학병원',
      77: '신갈',
      78: '기흥역',
      83: '역북초',
      85: '용인시장',
    }),
  },
  {
    id: 'one',
    name: '1호선',
    rail: '1001',
    dir: '청량리',
    stops: points(
      '구로 신도림 영등포 신길 대방 노량진역 용산 남영 서울역 시청 종각 종로3가 종로5가 동대문 동묘앞 신설동 제기동 청량리'.split(
        ' ',
      ),
    ),
  },
  {
    id: 'nine',
    name: '9호선',
    rail: '1009',
    dir: '중앙보훈병원',
    stops: points(
      '당산 국회의사당 여의도 샛강 노량진역 노들 흑석 동작 구반포 신반포 고속터미널 사평 신논현 언주 선정릉 삼성중앙 봉은사 종합운동장 삼전 석촌고분 석촌 송파나루 한성백제 올림픽공원 둔촌오륜 중앙보훈병원'.split(
        ' ',
      ),
    ),
  },
]
export const defaults: Settings = {
  pins: ['dj:22', 'dj:26', 'one:6', 'nine:5', 'one:9', 'gg:12', 'back:55'],
  routes: ['노량진역>서울역', '대방>서울역'],
  custom: ['track:one', 'arrive:노량진역', 'trip:노량진역>서울역'],
  widget: 'track:one',
  start: false,
  alert: false,
  live: false,
}
export function line(id: string) {
  return lines.find((l) => l.id === id)!
}
export function short(name: string) {
  return name
    .replace('관악드림타운115동', '관악드림115동')
    .split('.')[0]
    .slice(0, 12)
}
export function pin(p: string) {
  const [id, seq] = p.split(':')
  return line(id)?.stops.find((s) => s.seq === Number(seq))
}
export function anchors(l: Line, pins: string[]) {
  return l.stops.filter((s) => pins.includes(l.id + ':' + s.seq))
}
export function entries(cfg: Settings) {
  const set = new Set<string>()
  for (const p of cfg.pins) {
    const s = pin(p)
    if (s) set.add('arrive:' + s.name)
  }
  for (const l of lines)
    if (anchors(l, cfg.pins).length) set.add('track:' + l.id)
  for (const r of cfg.routes) set.add('trip:' + r)
  return [...set]
}
export function title(id: string) {
  const [mode, key] = id.split(':')
  if (mode === 'track') return line(key).name + ' · ' + line(key).dir + ' 방면'
  return key.split('>').map(short).join(' → ')
}
export function windowFor(l: Line, pins: string[]) {
  const a = anchors(l, pins),
    n = l.stops.length
  if (!a.length) return l.stops
  const i = l.stops.indexOf(a[0])
  if (a.length === 1) {
    const start = Math.max(0, Math.min(i - 7, n - 15))
    return l.stops.slice(start, start + 15)
  }
  return l.stops.slice(Math.max(0, i - 1), l.stops.indexOf(a.at(-1)!) + 2)
}
// 한 줄에서 고속도로를 한 구간으로 배치하고 일반 정류장 간격은 균등하게 유지한다.
export function axis(stops: Point[], highway?: [number, number]) {
  const start = highway ? stops.findLastIndex((s) => s.seq < highway[0]) : -1
  const span = start >= 0 && start < stops.length - 1
  const gap = span ? 0.48 : 0
  const step = (1 - gap) / Math.max(1, stops.length - 1 - Number(span))
  const pos = (i: number) =>
    span && i > start ? (i - 1) * step + gap : i * step
  const x = (seq: number) => {
    const j = stops.findIndex((s) => s.seq >= seq)
    if (j < 0) return pos(stops.length - 1)
    if (!j) return 0
    const prev = stops[j - 1].seq
    return (
      pos(j - 1) +
      ((pos(j) - pos(j - 1)) * (seq - prev)) / (stops[j].seq - prev)
    )
  }
  return { x, road: span ? [pos(start), pos(start + 1)] : null }
}
export function stopName(l: Line, seq: number) {
  return (
    l.stops.find((s) => s.seq === seq)?.name ||
    pass[seq]?.split('(')[0] ||
    '이동 중'
  )
}
export function ordered(rows: Arrival[]) {
  return rows
    .filter((r) => (r.away ?? 0) >= 0 && (r.min ?? 0) >= 0)
    .sort(
      (a, b) =>
        (a.min ?? Infinity) - (b.min ?? Infinity) ||
        (a.away ?? Infinity) - (b.away ?? Infinity),
    )
}
export function eta(a: Arrival) {
  return a.min == null
    ? '시간 미제공'
    : a.min <= 1
      ? '곧 도착'
      : '도착 ' + a.min + '분 전'
}
export function approaching(l: Line, seq: number, cars: Vehicle[]): Arrival[] {
  return cars
    .filter((c) => c.seq <= seq)
    .map((c) => ({
      ...c,
      line: l.name,
      away: l.stops.filter((s) => s.seq > c.seq && s.seq <= seq).length,
    }))
}
export function demoCars(l: Line, t: number) {
  const samples: Record<string, number[]> = {
    dj: [5, 12, 23],
    gg: [8, 10, 32, 37, 42, 48],
    back: [55, 67, 72],
    one: [3, 5, 8, 12],
    nine: [2, 4, 8],
  }
  return samples[l.id].map((s, i) => ({
    no: String(1234 + i * 1021),
    kind: l.rail
      ? i % 2 && l.id === 'nine'
        ? '급행'
        : '일반'
      : i % 2
        ? ''
        : l.id === 'dj'
          ? '저상'
          : '2층',
    seq: s + (t % 3),
    seat: l.name === '5005' ? 12 - i : undefined,
  }))
}
export function leg(
  label: string,
  names: string[],
  minutes: number,
  dir?: string,
): Leg {
  return { label, stops: points(names), minutes, dir }
}
export function demoTrips(key: string): Trip[] {
  const [a, b] = key.split('>')
  const trips: Trip[] = []
  for (const l of lines) {
    const i = l.stops.findIndex((p) => p.name === a),
      j = l.stops.findIndex((p) => p.name === b)
    if (i < 0) continue
    if (j > i) {
      const minutes = l.highway ? 72 : 3 + (j - i) * 2
      trips.push({
        minutes,
        transfers: 0,
        legs: [
          {
            label: l.name,
            dir: l.dir,
            stops: l.stops.slice(i, j + 1),
            minutes,
          },
        ],
      })
    }
    if (l.id === 'dj' && b === '서울역') {
      for (const [seq, name] of [
        [26, '노량진'],
        [29, '대방'],
      ] as const) {
        if (seq <= i + 1) continue
        const first = Math.ceil((seq - i) * 1.2),
          rail = line('one').stops
        const railStops = rail.slice(
          rail.findIndex((p) => p.name === name || p.name === name + '역'),
          9,
        )
        const last = railStops.length * 2 + 1
        trips.push({
          minutes: first + last + 4,
          transfers: 1,
          legs: [
            {
              label: l.name,
              dir: l.dir,
              stops: l.stops.slice(i, seq),
              minutes: first,
            },
            leg('도보', [l.stops[seq - 1].name, name + '역 승강장'], 4),
            { label: '1호선', dir: '청량리', stops: railStops, minutes: last },
          ],
        })
      }
    }
  }
  return trips.sort((a, b) => a.minutes - b.minutes)
}
export function demo(id: string, cfg: Settings, t = 0): Result {
  const [mode, key] = id.split(':')
  if (mode === 'trip') return { trips: demoTrips(key) }
  if (mode === 'track') return { cars: demoCars(line(key), t) }
  const rows = lines.flatMap((l) =>
    anchors(l, cfg.pins)
      .filter((s) => s.name === key)
      .flatMap<Arrival>((s) => {
        if (l.id === 'gg')
          return [2, 4, 10].map((away, i) => ({
            line: l.name,
            no: String(4234 + i),
            kind: i ? '' : '2층',
            seq: 12 - away,
            min: [5, 9, 24][i],
            away,
            seat: 12 - i,
          }))
        return approaching(l, s.seq, demoCars(l, t)).map((a) => ({
          ...a,
          min: a.away! * 2 + 1,
        }))
      }),
  )
  return { rows: ordered(rows) }
}
// GPS를 정류장 사이 선분에 투영한다. 경로에서 멀면 위치 추정을 보류한다.
export function locate(stops: Point[], lat: number, lon: number) {
  let best = 350,
    seq: number | undefined
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1],
      b = stops[i]
    if (!a.lat || !a.lon || !b.lat || !b.lon) continue
    const x = (lon - a.lon) * 88000,
      y = (lat - a.lat) * 111000,
      dx = (b.lon - a.lon) * 88000,
      dy = (b.lat - a.lat) * 111000
    const f = Math.max(
      0,
      Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)),
    )
    const dist = Math.hypot(x - dx * f, y - dy * f)
    if (dist < best) {
      best = dist
      seq = a.seq + (b.seq - a.seq) * f
    }
  }
  return seq
}
