import type { Leg, Point, Result, Trip } from '../src/transit.ts'

export const GOOGLE_TRANSIT_URL =
  'https://routes.googleapis.com/directions/v2:computeRoutes'

type Location = { latLng?: { latitude?: number; longitude?: number } }
type Stop = { name?: string; location?: Location }
type Step = {
  travelMode?: string
  staticDuration?: string
  startLocation?: Location
  endLocation?: Location
  navigationInstruction?: { instructions?: string }
  transitDetails?: {
    headsign?: string
    stopDetails?: { departureStop?: Stop; arrivalStop?: Stop }
    transitLine?: {
      nameShort?: string
      name?: string
      vehicle?: { name?: { text?: string } }
    }
  }
}

type RouteResponse = {
  routes?: {
    duration?: string
    legs?: { steps?: Step[] }[]
  }[]
}

export type GoogleRoutesEnv = { GOOGLE_MAPS_API_KEY?: string }

const fieldMask = [
  'routes.duration',
  'routes.legs.steps.travelMode',
  'routes.legs.steps.staticDuration',
  'routes.legs.steps.startLocation',
  'routes.legs.steps.endLocation',
  'routes.legs.steps.navigationInstruction.instructions',
  'routes.legs.steps.transitDetails.headsign',
  'routes.legs.steps.transitDetails.stopDetails',
  'routes.legs.steps.transitDetails.transitLine.nameShort',
  'routes.legs.steps.transitDetails.transitLine.name',
  'routes.legs.steps.transitDetails.transitLine.vehicle.name',
].join(',')

export class RoutesError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function point(
  name: string,
  seq: number,
  ...locations: (Location | undefined)[]
): Point {
  const { latitude: lat, longitude: lon } =
    locations.find(
      (location) =>
        Number.isFinite(location?.latLng?.latitude) &&
        Number.isFinite(location?.latLng?.longitude),
    )?.latLng ?? {}
  return { name, seq, lat, lon }
}

function seconds(value?: string): number {
  return value && /^\d+(\.\d+)?s$/.test(value) ? Number(value.slice(0, -1)) : 0
}

export function parseGoogleTransit(
  data: RouteResponse,
  destination: string,
): Trip[] {
  if (!Array.isArray(data.routes)) return []
  return data.routes.flatMap((route, rank) => {
    const steps = (route.legs || []).flatMap((leg) => leg.steps || [])
    if (!steps.some((step) => step.travelMode === 'TRANSIT')) return []
    const legs: Leg[] = []
    for (const [index, step] of steps.entries()) {
      const before = steps[index - 1]
      const after = steps[index + 1]
      if (step.travelMode === 'WALK') {
        const instruction = step.navigationInstruction?.instructions
        const current = legs.at(-1)
        const nextName = after?.transitDetails?.stopDetails?.departureStop?.name
        const name = nextName || (after ? '도보 이동' : destination)
        const end = point(
          name,
          (current?.label === '도보' ? current.stops.length : 1) + 1,
          step.endLocation,
        )
        if (current?.label === '도보') {
          current.stops.push(end)
          current.minutes += seconds(step.staticDuration) / 60
        } else {
          const start =
            before?.transitDetails?.stopDetails?.arrivalStop?.name ||
            '현재 위치'
          legs.push({
            label: '도보',
            minutes: seconds(step.staticDuration) / 60,
            dir: instruction,
            stops: [point(start, 1, step.startLocation), end],
          })
        }
      } else if (step.travelMode === 'TRANSIT') {
        const transit = step.transitDetails
        const line = transit?.transitLine
        const departure = transit?.stopDetails?.departureStop
        const arrival = transit?.stopDetails?.arrivalStop
        legs.push({
          label:
            line?.nameShort ||
            line?.name ||
            line?.vehicle?.name?.text ||
            '대중교통',
          dir: transit?.headsign,
          minutes: seconds(step.staticDuration) / 60,
          stops: [
            point(
              departure?.name || '승차 정류장',
              1,
              departure?.location,
              step.startLocation,
            ),
            point(
              arrival?.name || '하차 정류장',
              2,
              arrival?.location,
              step.endLocation,
            ),
          ],
        })
      }
    }
    const duration = seconds(route.duration)
    if (!duration) return []
    return [
      {
        minutes: Math.ceil(duration / 60),
        legs: legs.map((leg) => ({ ...leg, minutes: Math.ceil(leg.minutes) })),
        transfers: Math.max(
          0,
          legs.filter((leg) => leg.label !== '도보').length - 1,
        ),
        googleRank: rank,
      },
    ]
  })
}

export async function googleTransit(
  payload: unknown,
  env: GoogleRoutesEnv,
): Promise<Result> {
  const { origin, destination } = (payload || {}) as {
    origin?: { lat?: number; lon?: number }
    destination?: string
  }
  const lat = origin?.lat
  const lon = origin?.lon
  const address = typeof destination === 'string' ? destination.trim() : ''
  if (
    typeof lat !== 'number' ||
    typeof lon !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180 ||
    (!lat && !lon) ||
    !address ||
    address.length > 180
  ) {
    throw new RoutesError(400, '현재 위치와 목적지를 확인하세요')
  }
  if (!env.GOOGLE_MAPS_API_KEY)
    throw new RoutesError(
      503,
      '서버에 Google Routes API 키가 설정되지 않았습니다',
    )

  const response = await fetch(GOOGLE_TRANSIT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': env.GOOGLE_MAPS_API_KEY,
      'X-Goog-FieldMask': fieldMask,
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: lat, longitude: lon } } },
      destination: { address },
      travelMode: 'TRANSIT',
      computeAlternativeRoutes: true,
      languageCode: 'ko-KR',
      regionCode: 'KR',
    }),
    signal: AbortSignal.timeout(12000),
  }).catch(() => {
    throw new RoutesError(502, 'Google Routes에 연결할 수 없습니다')
  })
  if (response.status === 429)
    throw new RoutesError(429, '길찾기 호출 한도에 도달했습니다')
  if (response.status === 403 || response.status === 401)
    throw new RoutesError(
      503,
      'Google Cloud에서 Routes API 권한과 결제 설정을 확인하세요',
    )
  if (response.status === 404)
    return { trips: [], warning: '목적지 또는 대중교통 경로를 찾지 못했습니다' }
  if (!response.ok)
    throw new RoutesError(502, 'Google Routes에서 경로를 찾지 못했습니다')
  const trips = parseGoogleTransit(await response.json(), address)
  return trips.length
    ? { trips }
    : { trips, warning: '대중교통 경로를 찾지 못했습니다' }
}
