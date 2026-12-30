import { journey, JourneyError, nearbyStops, places } from './journeys.ts'
import type { JourneyEnv } from './journeys.ts'
import {
  live,
  routeStops,
  searchRoutes,
  searchStations,
  stationPassingRoutes,
} from './providers.ts'
import { entries, normalizeSettings } from '../src/transit.ts'
import type { Provider } from '../src/transit.ts'
import { widget } from '../src/widget.ts'

const CORS_HEADERS = {
  'Content-Type': 'application/json;charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
}

function jsonResponse(status: number, data: unknown) {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS })
}

export async function handleApiRequest(
  url: URL,
  method = 'GET',
  env: JourneyEnv = {},
  body?: () => Promise<string>,
): Promise<Response> {
  if (method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS })

  const { pathname, searchParams: q } = url
  try {
    if (
      (pathname === '/api/journeys' || pathname === '/api/search/nearby') &&
      method === 'POST'
    ) {
      const payload = await body?.()
      if (!payload || payload.length > 4096)
        return jsonResponse(400, { error: '출발지와 목적지 정보를 확인하세요' })
      const request = JSON.parse(payload)
      if (pathname === '/api/search/nearby')
        return jsonResponse(200, await nearbyStops(request, env))
      const { from, to } = request
      if (
        !from ||
        typeof to?.name !== 'string' ||
        !to.name.trim() ||
        to.name.length > 160
      )
        return jsonResponse(400, { error: '목적지를 다시 선택하세요' })
      return jsonResponse(200, await journey(from, to, env))
    }
    if (method !== 'GET')
      return jsonResponse(405, { error: '지원하지 않는 요청 방식' })
    if (pathname === '/api/search/places') {
      const keyword = (q.get('q') || '').trim()
      if (!keyword || keyword.length > 80)
        return jsonResponse(400, { error: '장소명이나 주소를 확인하세요' })
      return jsonResponse(200, await places(keyword, env))
    }
    if (pathname === '/api/health') {
      return jsonResponse(200, { ok: true })
    }
    if (pathname === '/api/search/stations') {
      const keyword = (q.get('q') || '').trim()
      if (!keyword) return jsonResponse(200, [])
      return jsonResponse(200, await searchStations(keyword))
    }
    if (pathname === '/api/station/routes') {
      const provider = q.get('provider') as Provider
      const stationId = q.get('stationId') || ''
      const arsId = q.get('arsId') || ''
      if (provider !== 'seoul' && provider !== 'gyeonggi') {
        return jsonResponse(400, { error: '지역(seoul/gyeonggi) 확인 필요' })
      }
      return jsonResponse(
        200,
        await stationPassingRoutes(provider, stationId, arsId),
      )
    }
    if (pathname === '/api/search/routes') {
      const keyword = (q.get('q') || '').trim()
      if (!keyword) return jsonResponse(200, [])
      return jsonResponse(200, await searchRoutes(keyword))
    }
    if (pathname === '/api/route/stops') {
      const provider = q.get('provider') as Provider
      const routeId = q.get('routeId') || ''
      if ((provider !== 'seoul' && provider !== 'gyeonggi') || !routeId) {
        return jsonResponse(400, { error: '노선 정보 확인 필요' })
      }
      return jsonResponse(200, await routeStops(provider, routeId))
    }
    if (pathname === '/api/status' || pathname === '/api/widget') {
      const raw = JSON.parse(q.get('selection') || '{}')
      const cfg = normalizeSettings(raw)
      const all = entries(cfg)
      const ids =
        cfg.widget === 'custom'
          ? cfg.custom.filter((id) => all.includes(id)).slice(0, 4)
          : all.includes(cfg.widget)
            ? [cfg.widget]
            : []
      if (!ids.length) {
        if (pathname === '/api/widget') {
          return jsonResponse(200, {
            summary: '대중교통\n즐겨찾기를 추가하세요',
            detail:
              '대중교통 알리미\n휴대폰에서 즐겨찾기와 위젯 대상을 선택하세요',
          })
        }
        return jsonResponse(200, { warning: '조회 대상 없음' })
      }
      const data = await Promise.all(
        ids.map(async (id) => {
          try {
            return await live(id, cfg)
          } catch {
            return { warning: '교통정보 조회 실패' }
          }
        }),
      )
      if (pathname === '/api/widget') {
        const stamp =
          '조회 ' +
          new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul' })
        return jsonResponse(200, widget(cfg, data, stamp))
      }
      return jsonResponse(200, data[0])
    }
    return jsonResponse(404, { error: '존재하지 않는 경로' })
  } catch (error) {
    if (error instanceof JourneyError)
      return jsonResponse(error.status, { error: error.message })
    return jsonResponse(400, { error: '잘못된 요청' })
  }
}
