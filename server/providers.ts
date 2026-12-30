import { distanceMeters } from '../src/transit.ts'
import { trackKey, trackingFavorites } from '../src/transit.ts'
import { approaching, ordered, parseEntryId, short } from '../src/transit.ts'
import type {
  Arrival,
  ArriveFav,
  Leg,
  PassingRoute,
  Point,
  Provider,
  Result,
  RouteSearchResult,
  Settings,
  StationSearchResult,
  TrackFav,
  Trip,
  TripFav,
  TripEndpoint,
  Vehicle,
} from '../src/transit.ts'

type Row = Record<string, any>

const cache = new Map<string, { until: number; promise: Promise<any> }>()

function cached<T>(
  key: string,
  ms: number,
  load: () => Promise<T>,
): Promise<T> {
  const found = cache.get(key)
  if (found && found.until > Date.now()) return found.promise
  if (cache.size > 200) cache.delete(cache.keys().next().value!)
  const promise = load().catch((e) => {
    if (cache.get(key)?.promise === promise) cache.delete(key)
    throw e
  })
  cache.set(key, { until: Date.now() + ms, promise })
  return promise
}

async function fetchJson(url: string, init?: RequestInit): Promise<Row> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(7000) })
  if (!r.ok) throw Error('교통정보 응답 오류 (' + r.status + ')')
  const bytes = await r.arrayBuffer()
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return JSON.parse(new TextDecoder('euc-kr').decode(bytes))
  }
}

let eucKrMap: Map<string, string> | undefined
function getEucKrMap() {
  if (eucKrMap) return eucKrMap
  eucKrMap = new Map()
  const dec = new TextDecoder('euc-kr')
  const pair = new Uint8Array(2)
  for (let lead = 0xb0; lead <= 0xc8; lead++) {
    for (let trail = 0xa1; trail <= 0xfe; trail++) {
      pair[0] = lead
      pair[1] = trail
      const ch = dec.decode(pair)
      if (ch && ch !== '\uFFFD') {
        eucKrMap.set(
          ch,
          '%' +
            lead.toString(16).toUpperCase() +
            '%' +
            trail.toString(16).toUpperCase(),
        )
      }
    }
  }
  return eucKrMap
}

function encodeEucKrForm(params: Record<string, string>) {
  const map = getEucKrMap()
  return Object.entries(params)
    .map(([k, v]) => {
      let enc = ''
      for (const ch of v) {
        const code = ch.charCodeAt(0)
        if (
          (code >= 0x30 && code <= 0x39) ||
          (code >= 0x41 && code <= 0x5a) ||
          (code >= 0x61 && code <= 0x7a) ||
          ch === '-' ||
          ch === '_' ||
          ch === '.'
        ) {
          enc += ch
        } else if (map.has(ch)) {
          enc += map.get(ch)!
        } else {
          enc += encodeURIComponent(ch)
        }
      }
      return encodeURIComponent(k) + '=' + enc
    })
    .join('&')
}

function seoulBus(path: string, params: Record<string, string>, eucKr = false) {
  const origin = 'http://m.bus.go.kr'
  return fetchJson(origin + '/mBus/bus/' + path, {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Referer: origin + '/mBus/nearbus.bms',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: eucKr ? encodeEucKrForm(params) : new URLSearchParams(params),
  })
}

function topis(path: string, params: Record<string, string>) {
  return fetchJson('https://topis.seoul.go.kr/map/busMap/' + path + '.do', {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Referer: 'https://topis.seoul.go.kr/map/openBusMap.do',
    },
    body: new URLSearchParams(params),
  })
}

function gbis(params: Record<string, string>) {
  return fetchJson('https://www.gbis.go.kr/gbis2014/schBusAPI.action', {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Referer: 'https://www.gbis.go.kr/gbis2014/schBus.action?tabCode=route',
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
    },
    body: new URLSearchParams(params),
  })
}

const num = (v: unknown) =>
  /^\d+$/.test(String(v).trim()) ? Number(v) : undefined

function busKind(v: Row) {
  if (+v.lowPlate === 2 || +v.vehType === 4 || +v.plateType === 4) return '2층'
  if (+v.lowPlate === 1 || +v.busType === 1) return '저상'
  if (+v.busType === 2) return '굴절'
  return ''
}

function parseSeoulArrMsg(
  msg: string,
  traTimeSec?: string,
): {
  min?: number
  away?: number
  statusText?: string
} {
  const s = String(msg || '').trim()
  if (!s) return {}
  if (s.includes('곧 도착')) return { min: 0, away: 1, statusText: '곧 도착' }
  const awayMatch = s.match(/\[(\d+)번째\s*전\]/)
  const away = awayMatch ? Number(awayMatch[1]) : undefined
  const minMatch = s.match(/(\d+)분/)
  let min = minMatch ? Number(minMatch[1]) : undefined
  const sec = num(traTimeSec)
  if (min == null && sec != null && sec > 0)
    min = Math.max(1, Math.ceil(sec / 60))
  return {
    min,
    away,
    statusText: min == null ? s.replace(/\[.*?\]/g, '').trim() : undefined,
  }
}

export function parseGBISArrivals(
  data: Row,
  filterRouteIds?: Set<string>,
): Arrival[] {
  const list: Row[] = data.result?.busArrivalInfo || []
  const out: Arrival[] = []
  for (const r of list) {
    const rid = String(r.routeId || '')
    if (filterRouteIds?.size && !filterRouteIds.has(rid)) continue
    const lineName = String(r.routeName || rid)
    const staOrd = num(r.staOrder) ?? 0
    const dir = String(r.routeDestName || '')
    let added = false
    for (const i of [1, 2]) {
      const min = num(r['predictTime' + i])
      const away = num(r['locationNo' + i])
      if (min == null && away == null) continue
      added = true
      out.push({
        line: lineName,
        routeId: rid,
        min,
        away,
        seq: Math.max(0, staOrd - (away || 0)),
        no: String(r['plateNo' + i] || '').slice(-4),
        seat: num(r['remainSeatCnt' + i]),
        kind: busKind({
          lowPlate: r['lowPlate' + i],
          plateType: r['plateType' + i],
        }),
        direction: dir,
      })
    }
    if (!added && filterRouteIds?.size) {
      out.push({
        line: lineName,
        routeId: rid,
        no: '',
        kind: '',
        seq: staOrd,
        statusText: r.drvEnd === 'Y' ? '운행종료' : '도착정보없음',
        direction: dir,
      })
    }
  }
  return out
}

export function parseSeoulArrivals(
  data: Row,
  filterRouteIds?: Set<string>,
): Arrival[] {
  const list: Row[] = data.resultList || []
  const out: Arrival[] = []
  for (const r of list) {
    const rid = String(r.busRouteId || '')
    if (filterRouteIds?.size && !filterRouteIds.has(rid)) continue
    const lineName = String(r.rtNm || rid)
    const staOrd = num(r.staOrd) ?? 0
    const dir = String(r.adirection || '')
    let added = false
    for (const i of [1, 2]) {
      const msg = String(r['arrmsg' + i] || '').trim()
      if (!msg || msg === '운행종료' || msg === '출발대기') {
        if (i === 1 && msg && filterRouteIds?.size) {
          added = true
          out.push({
            line: lineName,
            routeId: rid,
            no: '',
            kind: '',
            seq: staOrd,
            statusText: msg,
            direction: dir,
          })
        }
        continue
      }
      const parsed = parseSeoulArrMsg(msg, r['traTime' + i])
      if (parsed.min == null && parsed.away == null && !parsed.statusText)
        continue
      added = true
      out.push({
        line: lineName,
        routeId: rid,
        min: parsed.min,
        away: parsed.away,
        statusText: parsed.statusText,
        seq: num(r['sectOrd' + i]) ?? Math.max(0, staOrd - (parsed.away || 0)),
        no: String(r['plainNo' + i] || '').slice(-4),
        kind: busKind({ busType: r['busType' + i] }),
        direction: dir,
      })
    }
    if (!added && filterRouteIds?.size) {
      out.push({
        line: lineName,
        routeId: rid,
        no: '',
        kind: '',
        seq: staOrd,
        statusText: '도착정보없음',
        direction: dir,
      })
    }
  }
  return out
}

export async function searchStations(
  query: string,
): Promise<StationSearchResult[]> {
  const q = query.trim()
  if (!q) return []
  return cached('searchStn:' + q, 30000, async () => {
    const isArs = /^\d{4,6}$/.test(q)
    const tasks: Promise<StationSearchResult[]>[] = []

    // 1. Seoul bus stops
    if (isArs) {
      tasks.push(
        seoulBus('getStationByUid.bms', { arsId: q })
          .then((d) => {
            const first = (d.resultList || [])[0]
            if (!first) return []
            return [
              {
                provider: 'seoul' as const,
                stationId: String(first.stId || q),
                arsId: String(first.arsId || q),
                name: String(first.stNm || ''),
                direction: String(first.nxtStn || first.adirection || ''),
                region: '서울',
                lon: Number(first.gpsX) || undefined,
                lat: Number(first.gpsY) || undefined,
              },
            ]
          })
          .catch(() => []),
      )
    } else {
      tasks.push(
        seoulBus('getStationByName.bms', { stSrch: q }, true)
          .then((d) =>
            (d.resultList || [])
              .filter((r: Row) => r.arsId && String(r.arsId) !== '0')
              .slice(0, 20)
              .map((r: Row) => ({
                provider: 'seoul' as const,
                stationId: String(r.stId || ''),
                arsId: String(r.arsId || ''),
                name: String(r.stNm || ''),
                region: '서울',
                lon: Number(r.tmX) || undefined,
                lat: Number(r.tmY) || undefined,
              })),
          )
          .catch(() => []),
      )
    }

    // 2. Gyeonggi bus stops
    tasks.push(
      gbis({
        cmd: 'searchAllJson',
        searchKeyword: q,
        pageOfRoute: '1',
        pageOfBus: '1',
        pageOfSubway: '1',
        pageOfPOI: '1',
      })
        .then((d) =>
          (d.result?.busStation?.list || []).slice(0, 20).map((r: Row) => ({
            provider: 'gyeonggi' as const,
            stationId: String(r.stationId || ''),
            arsId: String(r.mobileNo || r.stationNo || '').trim(),
            name: String(r.stationNm || ''),
            region: String(r.regionName || r.gnm || '경기'),
            lon: Number(r.gpsX ?? r.x ?? r.longitude) || undefined,
            lat: Number(r.gpsY ?? r.y ?? r.latitude) || undefined,
            direction: String(r.centerYn === 'Y' ? '중앙차로' : ''),
          })),
        )
        .catch(() => []),
    )

    const results = (await Promise.all(tasks)).flat()
    const seen = new Set<string>()
    return results.filter((s) => {
      const k = s.provider + ':' + (s.arsId || s.stationId)
      if (!s.name || seen.has(k)) return false
      seen.add(k)
      return true
    })
  })
}

const MERCATOR_RADIUS = 6378137

export async function nearbyStops(origin: { lat: number; lon: number }) {
  const radians = Math.PI / 180
  const latitude = Math.max(-85, Math.min(85, origin.lat))
  const results = await Promise.allSettled([
    seoulBus('getStationByPos.bms', {
      tmX: String(origin.lon),
      tmY: String(origin.lat),
      radius: '1000',
    }).then((r): StationSearchResult[] => {
      if (!Array.isArray(r.resultList) && r.resultList !== null)
        throw Error('서울 주변 정류장 조회 실패')
      return (r.resultList ?? []).flatMap((stop: Row) => {
        const stationId = String(stop.stationId ?? '').trim()
        const arsId = String(stop.arsId ?? '').trim()
        const isGyeonggi = stationId.startsWith('2')
        if (!stop.stationNm) return []
        if (!isGyeonggi && (!/^\d{1,5}$/.test(arsId) || !Number(arsId)))
          return []
        return [
          {
            provider: isGyeonggi ? 'gyeonggi' : 'seoul',
            stationId: stationId || arsId,
            arsId:
              /^\d{1,5}$/.test(arsId) && Number(arsId)
                ? arsId.padStart(5, '0')
                : '',
            name: String(stop.stationNm),
            lat: Number(stop.gpsY),
            lon: Number(stop.gpsX),
          },
        ]
      })
    }),
    gbis({
      cmd: 'searchAroundBusStationJson',
      lon: String(MERCATOR_RADIUS * origin.lon * radians),
      lat: String(
        MERCATOR_RADIUS *
          Math.log(Math.tan(Math.PI / 4 + (latitude * radians) / 2)),
      ),
      radius: '1000',
    }).then((r): StationSearchResult[] => {
      const list = r?.result?.resultMap?.list
      if (!Array.isArray(list)) return []
      return list.flatMap((stop: Row) => {
        const stationId = String(stop.stationId ?? '')
        if (!stationId || !stop.stationNm) return []
        const x = Number(stop.lon)
        const y = Number(stop.lat)
        const projected = Math.abs(x) > 180 || Math.abs(y) > 90
        return [
          {
            provider: 'gyeonggi',
            stationId,
            name: String(stop.stationNm),
            arsId: String(
              stop.staNoSi && stop.staNoSi !== '00000'
                ? stop.staNoSi
                : (stop.staNo ?? ''),
            ),
            lon: projected ? x / MERCATOR_RADIUS / radians : x,
            lat: projected
              ? (2 * Math.atan(Math.exp(y / MERCATOR_RADIUS)) - Math.PI / 2) /
                radians
              : y,
          },
        ]
      })
    }),
  ])
  if (results.every((result) => result.status === 'rejected'))
    throw Error('주변 정류장 조회 실패')
  const seen = new Set<string>()
  return results
    .flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
    .flatMap((stop) => {
      const distanceM = distanceMeters(origin, stop)
      const key = stop.provider + ':' + (stop.arsId || stop.stationId)
      if (distanceM == null || distanceM > 1000 || seen.has(key)) return []
      seen.add(key)
      return [{ ...stop, distanceM }]
    })
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, 24)
}

export async function stationPassingRoutes(
  provider: Provider,
  stationId: string,
  arsId: string,
): Promise<PassingRoute[]> {
  return cached(
    'stnRoutes:' + provider + ':' + (arsId || stationId),
    15000,
    async () => {
      if (provider === 'seoul') {
        const d = await seoulBus('getStationByUid.bms', {
          arsId: arsId || stationId,
        })
        const list: Row[] = d.resultList || []
        const seen = new Set<string>()
        return list
          .filter((r) => {
            const rid = String(r.busRouteId || '')
            if (!rid || seen.has(rid)) return false
            seen.add(rid)
            return true
          })
          .map((r) => ({
            provider: 'seoul' as const,
            routeId: String(r.busRouteId),
            routeName: String(r.rtNm || ''),
            direction: String(r.adirection || ''),
            staOrder: num(r.staOrd),
            arrmsg: String(r.arrmsg1 || ''),
          }))
      }
      const d = await gbis({ cmd: 'searchBusStationJson', stationId })
      const list: Row[] = d.result?.busArrivalInfo || []
      const seen = new Set<string>()
      return list
        .filter((r) => {
          const rid = String(r.routeId || '')
          if (!rid || seen.has(rid)) return false
          seen.add(rid)
          return true
        })
        .map((r) => ({
          provider: 'gyeonggi' as const,
          routeId: String(r.routeId),
          routeName: String(r.routeName || ''),
          direction: String(r.routeDestName || ''),
          staOrder: num(r.staOrder),
          arrmsg: num(r.predictTime1) != null ? r.predictTime1 + '분 후' : '',
        }))
    },
  )
}

export async function searchRoutes(
  query: string,
): Promise<RouteSearchResult[]> {
  const q = query.trim()
  if (!q) return []
  return cached('searchRoute:' + q, 30000, async () => {
    const [seoul, gyeonggi] = await Promise.all([
      seoulBus('getBusRouteList.bms', { strSrch: q }, true)
        .then((d) =>
          (d.resultList || []).slice(0, 20).map((r: Row) => ({
            provider: 'seoul' as const,
            routeId: String(r.busRouteId || ''),
            routeName: String(r.busRouteNm || ''),
            region: '서울',
            startName: String(r.stStationNm || ''),
            endName: String(r.edStationNm || ''),
          })),
        )
        .catch(() => []),
      gbis({
        cmd: 'searchAllJson',
        searchKeyword: q,
        pageOfRoute: '1',
        pageOfBus: '1',
        pageOfSubway: '1',
        pageOfPOI: '1',
      })
        .then((d) =>
          (d.result?.busRoute?.list || []).slice(0, 20).map((r: Row) => ({
            provider: 'gyeonggi' as const,
            routeId: String(r.routeId || ''),
            routeName: String(r.routeNm || ''),
            region: String(r.regionName || '경기'),
            startName: String(r.startStationName || ''),
            endName: String(r.endStationName || ''),
          })),
        )
        .catch(() => []),
    ])
    const seen = new Set<string>()
    return [...seoul, ...gyeonggi].filter((r) => {
      const k = r.provider + ':' + r.routeId
      if (!r.routeId || !r.routeName || seen.has(k)) return false
      seen.add(k)
      return true
    })
  })
}

export async function routeStops(
  provider: Provider,
  routeId: string,
): Promise<{ stops: Point[]; turnSeq?: number }> {
  return cached('routeStops:' + provider + ':' + routeId, 3600000, async () => {
    if (provider === 'seoul') {
      const r = await topis('selectBusLineStnList', { routId: routeId })
      const stops: Point[] = (r.rows || [])
        .map((s: Row) => {
          const name = String(s.stnName || s.name || '')
          return {
            name,
            seq: Number(s.stationOrd || 0),
            arsId: String(s.arsId || ''),
            isPass: name.includes('미정차'),
          }
        })
        .filter((s: Point) => s.name && s.seq > 0)
        .sort((a: Point, b: Point) => a.seq - b.seq)
      return { stops }
    }
    const d = await gbis({ cmd: 'searchRouteJson', routeId })
    const gg = d.result?.gg || {}
    const up: Row[] = gg.up?.list || []
    const down: Row[] = gg.down?.list || []
    const all = [...up, ...down]
    const stops: Point[] = all
      .map((s: Row, idx: number) => ({
        name: String(s.stationNm || ''),
        seq: Number(s.estiSeq || idx + 1),
        arsId: String(s.stationNo || '').trim(),
        stationId: String(s.stationId || ''),
        isPass: String(s.stationNm || '').includes('미정차'),
      }))
      .filter((s: Point) => s.name && s.seq > 0)
      .sort((a: Point, b: Point) => a.seq - b.seq)
    const turnSeq = num(gg.route?.turnSeq) ?? up.length
    return { stops, turnSeq }
  })
}

async function trackLive(fav: TrackFav): Promise<Result> {
  const { stops } = await routeStops(fav.provider, fav.routeId)
  if (fav.provider === 'seoul') {
    const cars = await cached('pos:seoul:' + fav.routeId, 4800, async () => {
      const d = await topis('getBusPosition', {
        url: '/getBusPosByRtid',
        routId: fav.routeId,
      })
      return (d.rows || [])
        .map((r: Row): Vehicle | null => {
          const seq = Number(r.sectOrd || r.lastStnOrd || 0)
          if (seq <= 0) return null
          const stamp = String(r.dataTm || '')
          return {
            seq,
            no: String(r.plainNo || '').slice(-4),
            kind: busKind({ busType: r.busType }),
            observed:
              stamp.length >= 12
                ? stamp.slice(8, 10) + ':' + stamp.slice(10, 12)
                : undefined,
          }
        })
        .filter((v: Vehicle | null): v is Vehicle => Boolean(v))
    })
    return { stops, cars }
  }
  const cars = await cached('pos:gyeonggi:' + fav.routeId, 4800, async () => {
    const d = await gbis({ cmd: 'searchRouteJson', routeId: fav.routeId })
    const list: Row[] = d.result?.realTime?.list || []
    const seqByStn = new Map<string, number>()
    for (const s of stops) {
      if (s.stationId && !seqByStn.has(s.stationId))
        seqByStn.set(s.stationId, s.seq)
    }
    return list
      .map((r: Row): Vehicle | null => {
        const pos = Array.isArray(r.busPosition)
          ? r.busPosition[0]
          : r.busPosition
        const seq =
          num(pos) ??
          seqByStn.get(String(r.fromStationId || '')) ??
          seqByStn.get(String(r.toStationId || '')) ??
          0
        if (seq <= 0) return null
        const plate = Array.isArray(r.busNo) ? r.busNo[0] : r.busNo
        return {
          seq,
          no: String(plate || '').slice(-4),
          kind: busKind(r),
          seat: num(r.seat),
        }
      })
      .filter((v: Vehicle | null): v is Vehicle => Boolean(v))
  })
  return { stops, cars }
}

async function arriveLive(fav: ArriveFav): Promise<Result> {
  const filter = new Set(fav.routes.map((r) => r.routeId))
  if (fav.provider === 'seoul') {
    const d = await cached('arr:seoul:' + fav.arsId, 4800, () =>
      seoulBus('getStationByUid.bms', { arsId: fav.arsId }),
    )
    return { rows: ordered(parseSeoulArrivals(d, filter)) }
  }
  const d = await cached('arr:gyeonggi:' + fav.stationId, 4800, () =>
    gbis({ cmd: 'searchBusStationJson', stationId: fav.stationId }),
  )
  return { rows: ordered(parseGBISArrivals(d, filter)) }
}

function pathPoint(name: string, seq: number, x: unknown, y: unknown): Point {
  const lon = Number(x)
  const lat = Number(y)
  if (
    x == null ||
    y == null ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    Math.abs(lon) > 180 ||
    Math.abs(lat) > 90 ||
    (!lon && !lat)
  )
    return { name, seq }
  return { name, seq, lon, lat }
}

export function parseTrips(
  response: Row,
  endpoints?: { from: TripEndpoint; to: TripEndpoint },
): Trip[] {
  if (!Array.isArray(response.result?.path)) throw Error('경로 조회 실패')
  return response.result.path
    .flatMap((path: Row): Trip[] => {
      const sections: Row[] = path.subPath
      const minutes = Number(path.info?.totalTime)
      if (!Array.isArray(sections) || !Number.isFinite(minutes) || minutes <= 0)
        return []
      const legs = sections.flatMap((section, index): Leg[] => {
        const lane = section.lane?.[0]
        const type = Number(section.trafficType)
        const duration = Number(section.sectionTime)
        if (![1, 2, 3].includes(type) || !Number.isFinite(duration)) return []
        if (type === 3 && duration <= 0 && !(Number(section.distance) > 0))
          return []
        const label =
          type === 3
            ? '도보'
            : type === 2
              ? String(lane?.busNo || '버스')
              : String(lane?.name || '지하철').replace(/^수도권 /, '')
        const previous = sections[index - 1]
        const next = sections[index + 1]
        const first = pathPoint(
          section.startName ||
            previous?.endName ||
            endpoints?.from.name ||
            '출발',
          1,
          section.startX ??
            previous?.endX ??
            (index === 0 ? endpoints?.from.lon : undefined),
          section.startY ??
            previous?.endY ??
            (index === 0 ? endpoints?.from.lat : undefined),
        )
        const last = pathPoint(
          section.endName || next?.startName || endpoints?.to.name || '목적지',
          2,
          section.endX ??
            next?.startX ??
            (!next ? endpoints?.to.lon : undefined),
          section.endY ??
            next?.startY ??
            (!next ? endpoints?.to.lat : undefined),
        )
        const stations = section.passStopList?.stations
        const stops =
          Array.isArray(stations) && stations.length >= 2
            ? stations.map((p: Row, i: number) =>
                pathPoint(
                  String(
                    p.stationName ||
                      (i === 0
                        ? first.name
                        : i === stations.length - 1
                          ? last.name
                          : '정류장'),
                  ),
                  i + 1,
                  p.x,
                  p.y,
                ),
              )
            : [first, last]
        return [
          { label, stops, minutes: Math.max(0, duration), dir: section.way },
        ]
      })
      if (!legs.length || !legs.some((leg) => leg.label !== '도보')) return []
      return [
        {
          minutes,
          legs,
          transfers: Math.max(
            0,
            legs.filter((leg) => leg.label !== '도보').length - 1,
          ),
        },
      ]
    })
    .sort(
      (a: Trip, b: Trip) => a.minutes - b.minutes || a.transfers - b.transfers,
    )
}

function matchingStops(stops: Point[], endpoint: TripEndpoint): Point[] {
  const real = stops.filter((stop) => !stop.isPass)
  const byId = endpoint.stationId
    ? real.filter((stop) => stop.stationId === endpoint.stationId)
    : []
  if (byId.length || !endpoint.arsId || !Number(endpoint.arsId)) return byId
  return real.filter(
    (stop) =>
      stop.arsId &&
      stop.arsId.padStart(5, '0') === endpoint.arsId!.padStart(5, '0'),
  )
}

async function tripLive(fav: TripFav): Promise<Result> {
  const endpoints = [fav.from, fav.to] as const
  const passing = await Promise.allSettled(
    endpoints.map((endpoint) =>
      endpoint.provider && (endpoint.stationId || endpoint.arsId)
        ? stationPassingRoutes(
            endpoint.provider,
            endpoint.stationId || '',
            endpoint.arsId || '',
          )
        : Promise.resolve([]),
    ),
  )

  // A cross-city bus can appear under different station providers, and an
  // arrivals response may omit a route with no imminent vehicle at that stop.
  const candidates = new Map<
    string,
    { route: PassingRoute; orders: (number | undefined)[] }
  >()
  passing.forEach((result, index) => {
    if (result.status !== 'fulfilled') return
    for (const route of result.value) {
      if (
        fav.routeId
          ? route.routeId !== fav.routeId
          : fav.routeName && route.routeName !== fav.routeName
      )
        continue
      const key = trackKey(route.provider, route.routeId)
      const existing = candidates.get(key)
      if (existing) {
        existing.orders[index] = route.staOrder
        if (index === 0) existing.route = route
      } else {
        const orders = [undefined, undefined] as (number | undefined)[]
        orders[index] = route.staOrder
        candidates.set(key, { route, orders })
      }
    }
  })
  if (!candidates.size && fav.from.provider && fav.routeId && fav.routeName) {
    candidates.set(trackKey(fav.from.provider, fav.routeId), {
      route: {
        provider: fav.from.provider,
        routeId: fav.routeId,
        routeName: fav.routeName,
      },
      orders: [],
    })
  }

  const results = await Promise.allSettled(
    [...candidates].map(
      async ([key, { route, orders }]): Promise<Trip | undefined> => {
        const [provider, routeId] = key.split(':') as [Provider, string]
        const { stops } = await routeStops(provider, routeId)
        if (!stops.length) throw Error('경유 정류장 목록 없음')
        const departures = matchingStops(stops, fav.from)
        const arrivals = matchingStops(stops, fav.to)
        const from =
          departures.find((stop) => stop.seq === orders[0]) ?? departures[0]
        if (!from) return
        const after = arrivals.filter((stop) => stop.seq > from.seq)
        const to = after.find((stop) => stop.seq === orders[1]) ?? after[0]
        if (!to) return
        const segment = stops.filter(
          (stop) => !stop.isPass && stop.seq >= from.seq && stop.seq <= to.seq,
        )
        if (segment.length < 2) return
        const minutes = Math.max(4, (segment.length - 1) * 2)
        return {
          routeId,
          minutes,
          transfers: 0,
          legs: [
            {
              label: route.routeName,
              dir: orders[0] != null ? route.direction : undefined,
              stops: segment,
              minutes,
            },
          ],
        }
      },
    ),
  )
  const trips = results.flatMap((result) =>
    result.status === 'fulfilled' && result.value ? [result.value] : [],
  )
  if (trips.length)
    return { trips: trips.sort((a, b) => a.minutes - b.minutes) }
  if ([...passing, ...results].some((result) => result.status === 'rejected'))
    return { warning: '경로 정류장 정보를 불러오지 못했습니다' }
  return {
    trips: [],
    warning:
      short(fav.from.name, 8) + '→' + short(fav.to.name, 8) + ' 직통 버스 없음',
  }
}

export async function live(id: string, cfg: Settings): Promise<Result> {
  const [mode, key] = parseEntryId(id)
  if (mode === 'arrive') {
    const fav = cfg.arrives.find((a) => a.id === key)
    if (!fav) throw Error('즐겨찾기 정류장 없음')
    return arriveLive(fav)
  }
  if (mode === 'track') {
    const fav = trackingFavorites(cfg).find((t) => t.id === key)
    if (!fav) throw Error('즐겨찾기 노선 없음')
    return trackLive(fav)
  }
  if (mode === 'trip') {
    const fav = cfg.trips.find((t) => t.id === key)
    if (!fav) throw Error('즐겨찾기 경로 없음')
    if (fav.googleRank != null) return { warning: '플러그인에서 경로 검색' }
    return fav.journey ? { trips: [fav.journey] } : tripLive(fav)
  }
  return { warning: '지원하지 않는 항목' }
}

export { approaching }
