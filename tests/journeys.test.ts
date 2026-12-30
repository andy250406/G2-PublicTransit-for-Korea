import test from 'node:test'
import assert from 'node:assert/strict'
import { handleApiRequest } from '../server/handler.ts'

const from = { name: '현재 위치', lat: 37.55, lon: 126.97 }
const to = { name: '목적지', lat: 37.57, lon: 126.98 }
const invoke = (path: string, method: string, body?: unknown, env = {}) =>
  handleApiRequest(
    new URL(path, 'https://worker.test'),
    method,
    env,
    body == null ? undefined : async () => JSON.stringify(body),
  )

test('join place search and phone GPS to a walking, bus and subway route', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(String(input))
    if (url.hostname === 'dapi.kakao.com') {
      assert.equal(options.headers.Authorization, 'KakaoAK fixture-kakao')
      assert.equal(url.searchParams.get('query'), '목적지')
      return Response.json({
        documents: [{ x: to.lon, y: to.lat, place_name: to.name }],
      })
    }
    assert.equal(url.hostname, 'api.odsay.com')
    assert.equal(url.searchParams.get('SX'), String(from.lon))
    assert.equal(url.searchParams.get('SY'), String(from.lat))
    assert.equal(url.searchParams.get('EX'), String(to.lon))
    assert.equal(url.searchParams.get('EY'), String(to.lat))
    return Response.json({
      result: {
        path: [
          {
            info: { totalTime: 21 },
            subPath: [
              { trafficType: 3, sectionTime: 3 },
              {
                trafficType: 2,
                sectionTime: 7,
                startName: '탑승',
                endName: '환승',
                startX: 126.971,
                startY: 37.551,
                lane: [{ busNo: '11' }],
              },
              {
                trafficType: 1,
                sectionTime: 9,
                startName: '환승역',
                endName: '하차역',
                endX: 126.979,
                endY: 37.569,
                lane: [{ name: '수도권 1호선' }],
              },
              { trafficType: 3, sectionTime: 2 },
            ],
          },
        ],
      },
    })
  })
  const env = {
    KAKAO_REST_API_KEY: 'fixture-kakao',
    ODSAY_KEY: 'fixture-odsay',
  }
  const [place] = await (
    await invoke('/api/search/places?q=목적지', 'GET', undefined, env)
  ).json()
  assert.equal(place.lon, to.lon)
  assert.equal(place.name, to.name)
  const response = await invoke(
    '/api/journeys',
    'POST',
    { from, to: place },
    env,
  )
  assert.equal(response.status, 200)
  const {
    trips: [trip],
  } = await response.json()
  assert.deepEqual(
    trip.legs.map((l) => l.label),
    ['도보', '11', '1호선', '도보'],
  )
  assert.equal(trip.transfers, 1)
  assert.equal(trip.legs[0].stops[0].lat, from.lat)
  assert.equal(trip.legs.at(-1).stops[1].name, to.name)
})

test('nearby stops are sorted by straight-line distance and preserve arrival-provider IDs', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(String(input))
    if (url.hostname === 'apis.data.go.kr') {
      assert.equal(url.searchParams.get('gpsLati'), String(from.lat))
      return Response.json({
        response: {
          header: { resultCode: '00' },
          body: {
            items: {
              item: [
                {
                  nodeno: '21212',
                  nodenm: '먼정류장',
                  gpslati: 37.554,
                  gpslong: 126.97,
                },
                {
                  nodeno: '21213',
                  nodenm: '가까운정류장',
                  gpslati: 37.551,
                  gpslong: 126.97,
                },
                {
                  nodeno: '21214',
                  nodenm: '반경밖',
                  gpslati: 37.58,
                  gpslong: 126.97,
                },
              ],
            },
          },
        },
      })
    }
    if (url.hostname === 'm.bus.go.kr') {
      const near = String(options.body).includes('21213')
      return Response.json({
        resultList: [
          {
            stId: near ? '110000013' : '110000012',
            arsId: near ? '21213' : '21212',
            stNm: near ? '가까운정류장' : '먼정류장',
          },
        ],
      })
    }
    return Response.json({ result: {} })
  })
  const response = await invoke('/api/search/nearby', 'POST', from, {
    TAGO_SERVICE_KEY: 'fixture-tago',
  })
  assert.equal(response.status, 200)
  const list = await response.json()
  assert.deepEqual(
    list.map((s) => s.stationId),
    ['110000013', '110000012'],
  )
  assert.deepEqual(
    list.map((s) => s.distanceM),
    [111, 445],
  )
})

test('route and nearby endpoints expose missing server credentials and support preflight', async () => {
  assert.equal(
    (await invoke('/api/journeys', 'POST', { from, to })).status,
    503,
  )
  assert.equal((await invoke('/api/search/nearby', 'POST', from)).status, 503)
  assert.equal((await invoke('/api/search/places?q=서울역', 'GET')).status, 503)
  assert.equal(
    (await invoke('/api/journeys', 'OPTIONS')).headers.get(
      'Access-Control-Allow-Headers',
    ),
    'Content-Type',
  )
})
