import test from 'node:test'
import assert from 'node:assert/strict'
import { handleApiRequest } from '../server/handler.ts'

const from = {
  provider: 'gyeonggi',
  stationId: '228000749',
  arsId: '29409',
  name: '역북초',
}
const to = {
  provider: 'seoul',
  stationId: '101000026',
  arsId: '02121',
  name: '숭례문',
}
const lookup = async (start = from, end = to, routeId?: string) => {
  const query = new URL('https://worker.test/api/status')
  query.searchParams.set(
    'selection',
    JSON.stringify({
      widget: 'trip:5005-test',
      trips: [{ id: '5005-test', from: start, to: end, routeId }],
    }),
  )
  return (await handleApiRequest(query)).json()
}

test('5005 crosses into Seoul and reaches the selected stop after its turnaround', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(String(input))
    const params = new URLSearchParams(String(init.body))
    if (url.hostname === 'm.bus.go.kr') return Response.json({ resultList: [] })
    assert.equal(url.hostname, 'www.gbis.go.kr')
    if (params.get('cmd') === 'searchBusStationJson') {
      assert.equal(params.get('stationId'), from.stationId)
      return Response.json({
        result: {
          busArrivalInfo: [
            { routeId: '228000175', routeName: '5005', staOrder: '12' },
          ],
        },
      })
    }
    assert.equal(params.get('cmd'), 'searchRouteJson')
    assert.equal(params.get('routeId'), '228000175')
    return Response.json({
      result: {
        gg: {
          route: { turnSeq: 53 },
          up: {
            list: [
              {
                stationId: from.stationId,
                stationNo: from.arsId,
                stationNm: from.name,
                estiSeq: 12,
              },
              { stationNm: '서울역 회차', estiSeq: 53 },
            ],
          },
          down: {
            list: [
              {
                stationId: to.stationId,
                stationNo: '2121',
                stationNm: to.name,
                estiSeq: 55,
              },
            ],
          },
        },
      },
    })
  })
  const result = await lookup()
  assert.deepEqual(
    result.trips.map((trip) => trip.routeId),
    ['228000175'],
  )
  assert.deepEqual(
    result.trips[0].legs[0].stops.map((stop) => stop.seq),
    [12, 53, 55],
  )
  const reversed = await lookup(to, from)
  assert.equal(reversed.trips.length, 0)
  assert.match(reversed.warning, /직통 버스 없음/)
  assert.equal((await lookup(from, to, '228000175')).trips.length, 1)
  assert.equal((await lookup(from, to, '228999999')).trips?.length ?? 0, 0)
  assert.ok(upstream.mock.calls.length >= 3)
})
