import test from 'node:test'
import assert from 'node:assert/strict'
import { handleApiRequest } from '../server/handler.ts'

const origin = { lat: 37.55, lon: 126.97 }
const request = (body: unknown) =>
  handleApiRequest(
    new URL('https://worker.test/api/search/nearby'),
    'POST',
    async () => JSON.stringify(body),
  )

test('nearby uses public Seoul and Gyeonggi map requests without API keys', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(String(input))
    const params = new URLSearchParams(String(init.body))
    assert.equal(
      url.protocol,
      url.hostname === 'm.bus.go.kr' ? 'http:' : 'https:',
    )
    assert.equal(params.get('radius'), '1000')
    if (url.hostname === 'm.bus.go.kr') {
      assert.ok(url.pathname.endsWith('/getStationByPos.bms'))
      assert.equal(params.get('tmX'), '126.97')
      assert.equal(params.get('tmY'), '37.55')
      return Response.json({
        resultList: [
          {
            arsId: '21212',
            stationId: '123',
            stationNm: '서울 정류장',
            gpsY: '37.554',
            gpsX: '126.97',
          },
          {
            arsId: '0',
            stationId: '124',
            stationNm: '미정차',
            gpsY: '37.55',
            gpsX: '126.97',
          },
          {
            arsId: '21214',
            stationId: '125',
            stationNm: '반경 밖',
            gpsY: '37.58',
            gpsX: '126.97',
          },
        ],
      })
    }
    assert.equal(url.hostname, 'www.gbis.go.kr')
    assert.equal(params.get('cmd'), 'searchAroundBusStationJson')
    const x = Number(params.get('lon'))
    const y = Number(params.get('lat'))
    assert.ok(x > 14_000_000 && y > 4_000_000)
    return Response.json({
      result: {
        resultMap: {
          list: [
            {
              stationId: '228000749',
              stationNm: '경기 정류장',
              staNo: '29409',
              lon: x + 140,
              lat: y,
            },
          ],
        },
      },
    })
  })
  const response = await request(origin)
  assert.equal(response.status, 200)
  const list = await response.json()
  assert.deepEqual(
    list.map((s) => [s.provider, s.stationId, s.arsId]),
    [
      ['gyeonggi', '228000749', '29409'],
      ['seoul', '123', '21212'],
    ],
  )
  assert.deepEqual(
    list.map((s) => s.distanceM),
    [111, 445],
  )
})

test('nearby distinguishes provider failure from no results', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({}, { status: 503 }),
  )
  assert.equal((await request(origin)).status, 502)
  assert.equal((await request({ lat: 90.01, lon: 127 })).status, 400)
})
