import { parseTrips, searchStations } from './providers.ts'
import { distanceMeters } from '../src/transit.ts'
import type {
  Result,
  StationSearchResult,
  TripEndpoint,
} from '../src/transit.ts'

export type JourneyEnv = {
  KAKAO_REST_API_KEY?: string
  ODSAY_KEY?: string
  TAGO_SERVICE_KEY?: string
}

export class JourneyError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function coordinates(value: unknown): { lat: number; lon: number } | undefined {
  if (!value || typeof value !== 'object') return
  const { lat, lon } = value as TripEndpoint
  if (
    typeof lat !== 'number' ||
    typeof lon !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180 ||
    (lat === 0 && lon === 0)
  )
    return
  return { lat, lon }
}

async function json(url: URL, headers?: HeadersInit) {
  try {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(9500),
    })
    if (!response.ok) throw Error()
    return await response.json()
  } catch {
    throw new JourneyError(502, '외부 교통 API 응답을 확인할 수 없습니다')
  }
}

export async function places(
  query: string,
  env: JourneyEnv,
): Promise<TripEndpoint[]> {
  if (!env.KAKAO_REST_API_KEY)
    throw new JourneyError(503, '서버에 장소 검색 API 키가 설정되지 않았습니다')
  const headers = { Authorization: 'KakaoAK ' + env.KAKAO_REST_API_KEY }
  const load = (kind: 'keyword' | 'address') => {
    const url = new URL(
      'https://dapi.kakao.com/v2/local/search/' + kind + '.json',
    )
    url.search = new URLSearchParams({ query, size: '8' }).toString()
    return json(url, headers)
  }
  // Keyword results include places and stations. Address lookup handles exact addresses.
  const result = await load('keyword')
  const documents = result.documents?.length
    ? result.documents
    : (await load('address')).documents
  return (Array.isArray(documents) ? documents : []).flatMap((doc) => {
    const point = coordinates({ lat: Number(doc.y), lon: Number(doc.x) })
    const name =
      doc.place_name || doc.road_address?.address_name || doc.address_name
    if (!point || typeof name !== 'string' || !name) return []
    return [
      {
        ...point,
        name,
        address: doc.road_address_name || doc.address_name || name,
      },
    ]
  })
}

export async function journey(
  from: TripEndpoint,
  to: TripEndpoint,
  env: JourneyEnv,
): Promise<Result> {
  const start = coordinates(from)
  const end = coordinates(to)
  if (!start || !end)
    throw new JourneyError(400, '출발지와 목적지 좌표를 확인하세요')
  if (start.lat === end.lat && start.lon === end.lon)
    throw new JourneyError(400, '현재 위치와 다른 목적지를 선택하세요')
  if (!env.ODSAY_KEY)
    throw new JourneyError(
      503,
      '서버에 대중교통 경로 API 키가 설정되지 않았습니다',
    )
  const url = new URL('https://api.odsay.com/v1/api/searchPubTransPathT')
  url.search = new URLSearchParams({
    SX: String(start.lon),
    SY: String(start.lat),
    EX: String(end.lon),
    EY: String(end.lat),
    apiKey: env.ODSAY_KEY,
  }).toString()
  const data = await json(url)
  if (data.error) {
    const errors = Array.isArray(data.error) ? data.error : [data.error]
    if (errors.some((error) => ['-98', '-99'].includes(String(error.code))))
      return { trips: [], warning: '검색된 대중교통 경로가 없습니다' }
    throw new JourneyError(
      502,
      '대중교통 경로 제공처에서 조회를 완료하지 못했습니다',
    )
  }
  const trips = parseTrips(data, {
    from: { ...from, ...start, name: '현재 위치' },
    to: { ...to, ...end },
  })
  return trips.length
    ? { trips }
    : { trips, warning: '검색된 대중교통 경로가 없습니다' }
}

export async function nearbyStops(
  position: unknown,
  env: JourneyEnv,
): Promise<StationSearchResult[]> {
  const origin = coordinates(position)
  if (!origin) throw new JourneyError(400, '현재 위치 좌표를 확인하세요')
  if (!env.TAGO_SERVICE_KEY)
    throw new JourneyError(
      503,
      '서버에 주변 정류장 API 키가 설정되지 않았습니다',
    )

  const url = new URL(
    'https://apis.data.go.kr/1613000/BusSttnInfoInqireService/getCrdntPrxmtSttnList',
  )
  url.search = new URLSearchParams({
    serviceKey: env.TAGO_SERVICE_KEY,
    gpsLati: String(origin.lat),
    gpsLong: String(origin.lon),
    pageNo: '1',
    numOfRows: '20',
    _type: 'json',
  }).toString()
  const data = await json(url)
  const tago = data.response
  if (!tago || String(tago.header?.resultCode).padStart(2, '0') !== '00')
    throw new JourneyError(
      502,
      '주변 정류장 제공처에서 조회를 완료하지 못했습니다',
    )
  const items = tago.body?.items?.item
  const nodes = (Array.isArray(items) ? items : items ? [items] : [])
    .flatMap((node) => {
      const point = coordinates({
        lat: Number(node.gpslati),
        lon: Number(node.gpslong),
      })
      if (!point || typeof node.nodenm !== 'string' || !node.nodenm) return []
      const distance = distanceMeters(origin, point)
      if (distance == null || distance > 1000) return []
      const ars = String(node.nodeno ?? '').trim()
      return [
        {
          ...point,
          name: node.nodenm,
          ars:
            /^\d{1,5}$/.test(ars) && Number(ars) > 0
              ? ars.padStart(5, '0')
              : '',
          distance,
        },
      ]
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 12)

  // TAGO and the arrival providers use different IDs. Resolve only identifiable
  // stops so that selecting a nearby result opens the correct arrival feed.
  const normalized = (name: string) => name.replace(/[\s.·]/g, '')
  const matches = await Promise.all(
    nodes.map(async (node) => {
      const sameName = (stop: StationSearchResult) =>
        normalized(stop.name) === normalized(node.name)
      const byNumber = node.ars ? await searchStations(node.ars) : []
      const exact = byNumber
        .filter((s) => s.arsId === node.ars && sameName(s))
        .filter((s) => (distanceMeters(node, s) ?? 0) <= 120)
      if (exact.length === 1)
        return {
          ...exact[0],
          lat: node.lat,
          lon: node.lon,
          distanceM: node.distance,
        }
      const byName = await searchStations(node.name)
      const candidates = [...exact, ...byName.filter(sameName)]
        .flatMap((s) => {
          const offset = distanceMeters(node, s)
          return offset != null && offset <= 45 ? [{ s, offset }] : []
        })
        .sort((a, b) => a.offset - b.offset)
      const first = candidates[0]
      if (first)
        return {
          ...first.s,
          lat: node.lat,
          lon: node.lon,
          distanceM: node.distance,
        }
    }),
  )
  const seen = new Set<string>()
  return matches.filter((s): s is NonNullable<typeof s> => {
    if (!s) return false
    const key = s.provider + ':' + (s.arsId || s.stationId)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
