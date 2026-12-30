import test from 'node:test'
import assert from 'node:assert/strict'
import { handleApiRequest } from '../server/handler.ts'

const env = { GOOGLE_MAPS_API_KEY: 'test-key' }
const origin = { lat: 37.55, lon: 126.97 }
const destination = '서울시청'
const request = () =>
  handleApiRequest(
    new URL('https://worker.test/api/transit/routes'),
    'POST',
    async () => JSON.stringify({ origin, destination }),
    env,
  )
const stop = (name: string) => ({
  name,
  location: { latLng: { latitude: 37.55, longitude: 126.97 } },
})
const transit = (line: string, start: string, end: string) => ({
  travelMode: 'TRANSIT',
  staticDuration: '360s',
  transitDetails: {
    transitLine: { nameShort: line },
    headsign: '서울역',
    stopDetails: { departureStop: stop(start), arrivalStop: stop(end) },
  },
})

test('one key authenticates one basic transit request with walking and rail legs', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async (input, init) => {
    assert.equal(
      String(input),
      'https://routes.googleapis.com/directions/v2:computeRoutes',
    )
    const headers = new Headers(init.headers)
    assert.equal(headers.get('X-Goog-Api-Key'), env.GOOGLE_MAPS_API_KEY)
    const body = JSON.parse(init.body)
    assert.equal(body.travelMode, 'TRANSIT')
    assert.equal(body.computeAlternativeRoutes, true)
    assert.equal(body.destination.address, destination)
    assert.deepEqual(body.origin.location.latLng, {
      latitude: origin.lat,
      longitude: origin.lon,
    })
    assert.equal(body.routingPreference, undefined)
    return Response.json({
      routes: [
        {
          duration: '1200s',
          legs: [
            {
              steps: [
                { travelMode: 'WALK', staticDuration: '60s' },
                { travelMode: 'WALK', staticDuration: '65s' },
                transit('11번', '출발 정류장', '환승 정류장'),
                transit('1호선', '환승역', '시청역'),
                { travelMode: 'WALK', staticDuration: '95s' },
              ],
            },
          ],
        },
      ],
    })
  })
  const response = await request()
  assert.equal(response.status, 200)
  assert.equal(upstream.mock.callCount(), 1)
  const {
    trips: [trip],
  } = await response.json()
  assert.equal(trip.googleRank, 0)
  assert.equal(trip.transfers, 1)
  assert.deepEqual(
    trip.legs.map((l) => l.label),
    ['도보', '11번', '1호선', '도보'],
  )
  assert.equal(trip.legs[0].minutes, 3)
  assert.equal(trip.legs.at(-1).stops.at(-1).name, destination)
})

test('quota errors are shown without retries and widget refresh never calls Google', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({}, { status: 429 }),
  )
  const response = await request()
  assert.equal(response.status, 429)
  assert.equal(upstream.mock.callCount(), 1)
  const url = new URL('https://worker.test/api/widget')
  url.searchParams.set(
    'selection',
    JSON.stringify({
      widget: 'trip:saved',
      trips: [
        {
          id: 'saved',
          from: { name: '현재 위치' },
          to: { name: destination },
          googleRank: 0,
        },
      ],
    }),
  )
  const widget = await handleApiRequest(url, 'GET', undefined, env)
  assert.equal(widget.status, 200)
  assert.match((await widget.json()).summary, /시청/)
  assert.equal(upstream.mock.callCount(), 1)
})
