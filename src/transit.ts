export type Provider = 'seoul' | 'gyeonggi'

export type Point = {
  name: string
  seq: number
  arsId?: string
  stationId?: string
  lat?: number
  lon?: number
  isPass?: boolean
}

export type StationSearchResult = {
  provider: Provider
  stationId: string
  arsId: string
  name: string
  direction?: string
  region?: string
  lat?: number
  lon?: number
}

export type PassingRoute = {
  provider: Provider
  routeId: string
  routeName: string
  routeType?: string
  direction?: string
  staOrder?: number
  arrmsg?: string
}

export type RouteSearchResult = {
  provider: Provider
  routeId: string
  routeName: string
  routeType?: string
  region?: string
  startName?: string
  endName?: string
}

export type ArriveRouteRef = {
  routeId: string
  routeName: string
  staOrder?: number
  direction?: string
}

export type ArriveFav = {
  id: string
  provider: Provider
  stationId: string
  arsId: string
  stationName: string
  direction?: string
  routes: ArriveRouteRef[]
}

export type TrackFav = {
  id: string
  provider: Provider
  routeId: string
  routeName: string
  startName?: string
  endName?: string
  direction?: string
  turnSeq?: number
  focusStops: { seq: number; name: string }[]
}

export type TripEndpoint = {
  name: string
  provider?: Provider
  stationId?: string
  arsId?: string
  lat?: number
  lon?: number
}

export type TripFav = {
  id: string
  from: TripEndpoint
  to: TripEndpoint
  routeId?: string
  routeName?: string
}

export type Vehicle = {
  seq: number
  no: string
  kind: string
  seat?: number
  stopName?: string
  observed?: string
}

export type Arrival = {
  line: string
  routeId?: string
  no: string
  kind: string
  seq: number
  away?: number
  min?: number
  seat?: number
  statusText?: string
  direction?: string
}

export type Leg = {
  label: string
  stops: Point[]
  minutes: number
  dir?: string
}

export type Trip = {
  routeId?: string

  minutes: number
  legs: Leg[]
  transfers: number
}

export type Result = {
  stops?: Point[]
  cars?: Vehicle[]
  rows?: Arrival[]
  trips?: Trip[]
  warning?: string
}

export type FontSizes = {
  header: number
  arriveMain: number
  arriveSub: number
  trackLabel: number
  trackList: number
  tripMain: number
  tripSub: number
  menuItem: number
}

export type Settings = {
  arrives: ArriveFav[]
  tracks: TrackFav[]
  hiddenTracks: string[]
  trips: TripFav[]
  custom: string[]
  widget: string
  start: boolean
  alert: boolean
  live: boolean
  fonts: FontSizes
}

export const modes = {
  arrive: '도착정보',
  track: '실시간 위치',
  trip: '길안내',
  custom: '바로보기',
} as const

export type Mode = keyof typeof modes

export const defaultFonts: FontSizes = {
  header: 20,
  arriveMain: 27,
  arriveSub: 20,
  trackLabel: 17,
  trackList: 19,
  tripMain: 22,
  tripSub: 17,
  menuItem: 22,
}

export const defaults: Settings = {
  arrives: [],
  tracks: [],
  hiddenTracks: [],
  trips: [],
  custom: [],
  widget: '',
  start: false,
  alert: false,
  live: true,
  fonts: { ...defaultFonts },
}

export function short(name: string, max = 12) {
  return name
    .replace(/\(.*?\)/g, '')
    .split('.')[0]
    .trim()
    .slice(0, max)
}

export function entryId(mode: Exclude<Mode, 'custom'>, itemId: string) {
  return mode + ':' + itemId
}

export function parseEntryId(id: string): [Mode, string] {
  const idx = id.indexOf(':')
  if (idx < 0) return ['arrive', id]
  return [id.slice(0, idx) as Mode, id.slice(idx + 1)]
}

export function trackingFavorites(cfg: Settings): TrackFav[] {
  const tracks = new Map(
    cfg.tracks.map((track) => [
      track.id,
      { ...track, focusStops: [...track.focusStops] },
    ]),
  )
  for (const stop of cfg.arrives) {
    for (const route of stop.routes) {
      const id = stop.provider + ':' + route.routeId
      if (cfg.hiddenTracks.includes(id)) continue
      const track = tracks.get(id) ?? {
        id,
        provider: stop.provider,
        routeId: route.routeId,
        routeName: route.routeName,
        focusStops: [],
      }
      const seq = route.staOrder
      if (
        seq != null &&
        seq > 0 &&
        !track.focusStops.some((s) => s.seq === seq)
      ) {
        track.focusStops.push({ seq, name: stop.stationName })
      }
      tracks.set(id, track)
    }
  }
  return [...tracks.values()]
}

export function entries(cfg: Settings): string[] {
  return [
    ...cfg.arrives.map((a) => entryId('arrive', a.id)),
    ...trackingFavorites(cfg).map((t) => entryId('track', t.id)),
    ...cfg.trips.map((t) => entryId('trip', t.id)),
  ]
}

export function title(id: string, cfg: Settings): string {
  const [mode, key] = parseEntryId(id)
  if (mode === 'arrive') {
    const a = cfg.arrives.find((x) => x.id === key)
    if (!a) return key
    return short(a.stationName, 14) + (a.arsId ? ' (' + a.arsId + ')' : '')
  }
  if (mode === 'track') {
    const t = trackingFavorites(cfg).find((x) => x.id === key)
    if (!t) return key
    return t.routeName + (t.endName ? ' · ' + short(t.endName, 10) : '')
  }
  if (mode === 'trip') {
    const t = cfg.trips.find((x) => x.id === key)
    if (!t) return key
    return (
      short(t.from.name, 10) +
      ' → ' +
      short(t.to.name, 10) +
      (t.routeName ? ' · ' + t.routeName : '')
    )
  }
  return '바로보기'
}

export function windowFor(stops: Point[], focusSeqs: number[]): Point[] {
  const real = stops.filter((s) => !s.isPass)
  const list = real.length ? real : stops
  if (!list.length) return []
  const anchors = list.filter((s) => focusSeqs.includes(s.seq))
  const n = list.length
  if (!anchors.length) return list.slice(0, 15)
  const i = list.indexOf(anchors[0])
  if (anchors.length === 1) {
    const start = Math.max(0, Math.min(i - 7, n - 15))
    return list.slice(start, start + 15)
  }
  return list.slice(Math.max(0, i - 1), list.indexOf(anchors.at(-1)!) + 2)
}

export function axis(stops: Point[]) {
  const n = Math.max(1, stops.length - 1)
  const pos = (i: number) => i / n
  const x = (seq: number) => {
    const j = stops.findIndex((s) => s.seq >= seq)
    if (j < 0) return 1
    if (j === 0) return 0
    const prev = stops[j - 1].seq
    const span = stops[j].seq - prev || 1
    return pos(j - 1) + ((pos(j) - pos(j - 1)) * (seq - prev)) / span
  }
  return { x }
}

export function stopName(
  stops: Point[],
  seq: number,
  fallback?: string,
): string {
  return stops.find((s) => s.seq === seq)?.name || fallback || '이동 중'
}

export function ordered(rows: Arrival[]): Arrival[] {
  return rows
    .filter((r) => (r.away ?? 0) >= 0 && (r.min ?? 0) >= 0)
    .sort(
      (a, b) =>
        (a.min ?? Infinity) - (b.min ?? Infinity) ||
        (a.away ?? Infinity) - (b.away ?? Infinity),
    )
}

export function eta(a: Arrival): string {
  if (a.min == null) return a.statusText || '정보 없음'
  if (a.min <= 1) return '곧 도착'
  return a.min + '분 후'
}

export function approaching(
  routeName: string,
  stops: Point[],
  targetSeq: number,
  cars: Vehicle[],
): Arrival[] {
  return cars
    .filter((c) => c.seq <= targetSeq)
    .map((c) => ({
      ...c,
      line: routeName,
      away: stops.filter(
        (s) => !s.isPass && s.seq > c.seq && s.seq <= targetSeq,
      ).length,
    }))
}

export function leg(
  label: string,
  names: string[],
  minutes: number,
  dir?: string,
): Leg {
  return {
    label,
    stops: names.map((name, i) => ({ name, seq: i + 1 })),
    minutes,
    dir,
  }
}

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

export function normalizeSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== 'object') return structuredClone(defaults)
  const r = raw as Partial<Settings>
  return {
    arrives: Array.isArray(r.arrives) ? r.arrives : [],
    tracks: Array.isArray(r.tracks) ? r.tracks : [],
    hiddenTracks: Array.isArray(r.hiddenTracks) ? r.hiddenTracks : [],
    trips: Array.isArray(r.trips) ? r.trips : [],
    custom: Array.isArray(r.custom) ? r.custom : [],
    widget: typeof r.widget === 'string' ? r.widget : '',
    start: Boolean(r.start),
    alert: Boolean(r.alert),
    live: r.live !== undefined ? Boolean(r.live) : true,
    fonts: {
      ...defaultFonts,
      ...(r.fonts && typeof r.fonts === 'object' ? r.fonts : {}),
    },
  }
}
