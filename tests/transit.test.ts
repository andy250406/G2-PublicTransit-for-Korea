import test from 'node:test'
import assert from 'node:assert/strict'
import {
  axis,
  windowFor,
  line,
  approaching,
  ordered,
  locate,
  defaults,
  demoTrips,
  demo,
} from '../src/transit.ts'
import { parseGBIS, parseTrips } from '../server/providers.ts'
import { widget } from '../src/widget.ts'
test('single favorite stays centered and edge padding is reassigned', () => {
  const l = line('dj')
  assert.equal(windowFor(l, ['dj:15'])[7].seq, 15)
  assert.equal(windowFor(l, ['dj:29']).length, 15)
  assert.deepEqual(
    windowFor(l, ['dj:5', 'dj:7']).map((s) => s.seq),
    [4, 5, 6, 7, 8],
  )
})
test('both highway directions preserve order and use one continuous segment', () => {
  for (const id of ['gg', 'back']) {
    const l = line(id),
      [start, end] = l.highway!
    const a = axis(l.stops, l.highway)
    assert.equal(a.x(l.stops[0].seq), 0)
    assert.ok(Math.abs(a.x(l.stops.at(-1)!.seq) - 1) < 1e-6)
    assert.ok(a.x(end) - a.x(start) > 0.37)
    assert.equal(
      approaching(l, end + 1, [{ seq: start, kind: '', no: '3' }])[0].away,
      1,
    )
  }
})
test('arrival records are scoped to the boarding stop and do not leak', () => {
  const d = {
    result: {
      busArrivalInfo: [
        {
          routeId: '228000175',
          staOrder: 12,
          locationNo1: 2,
          predictTime1: 3,
          remainSeatCnt1: '0',
        },
      ],
    },
  }
  const rows = parseGBIS(d, 12)
  assert.equal(rows[0].seat, 0)
  assert.deepEqual(parseGBIS(d, 55), [])
  assert.equal(rows[0].min, 3)
})
test('arrival sorting rejects passed vehicles and keeps unknown estimates last', () => {
  const a = { line: '1호선', kind: '일반', no: '1', seq: 3 }
  assert.deepEqual(
    ordered([a, { ...a, min: 4 }, { ...a, away: -1 }, { ...a, min: 0 }]).map(
      (r) => r.min,
    ),
    [0, 4, undefined],
  )
})
test('GPS interpolation and off-route signal rejection', () => {
  const points = [
    { seq: 1, lat: 37, lon: 127, name: 'a' },
    { seq: 2, lat: 37.01, lon: 127, name: 'b' },
  ]
  assert.ok(Math.abs(locate(points, 37.005, 127)! - 1.5) < 0.01)
  assert.equal(locate(points, 35, 128), undefined)
})
test('mixed mode trips sorted by time, transit directions and geometry retained', () => {
  const p = {
    info: { totalTime: 25 },
    subPath: [
      { trafficType: 2, sectionTime: 15, lane: [{ busNo: '100' }] },
      { trafficType: 3, sectionTime: 2 },
      {
        trafficType: 1,
        way: '시청',
        sectionTime: 8,
        lane: [{ name: '1호선' }],
        passStopList: {
          stations: [
            { x: 127, y: 37, stationName: 'a' },
            { x: 127, y: 37.1, stationName: 'b' },
          ],
        },
      },
    ],
  }
  const trips = parseTrips({
    result: { path: [p, { ...p, info: { totalTime: 20 } }] },
  })
  assert.equal(trips[0].minutes, 20)
  assert.equal(trips[0].transfers, 1)
  assert.equal(trips[0].legs[2].stops[0].lat, 37)
  assert.equal(trips[0].legs[2].dir, '시청')
  assert.ok(demoTrips('벽산아파트>서울역').length === 2)
})
test('each dashboard mode fits nine rows', () => {
  for (const id of [...defaults.custom, 'custom']) {
    const cfg = { ...defaults, widget: id }
    const w = widget(
      cfg,
      (id === 'custom' ? cfg.custom : [id]).map((v) => demo(v, cfg)),
      '예시',
    )
    for (const text of Object.values(w)) {
      assert.ok(text.startsWith('예시'))
      assert.ok(text.split('\n').length <= 9)
    }
  }
})
