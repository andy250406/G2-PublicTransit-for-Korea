import test from 'node:test'
import assert from 'node:assert/strict'
import {
  approaching,
  axis,
  defaults,
  entries,
  locate,
  normalizeSettings,
  trackingFavorites,
  trackingEntry,
  trackingStopSequences,
  ordered,
  windowFor,
} from '../src/transit.ts'
import {
  parseGBISArrivals,
  parseSeoulArrivals,
  parseTrips,
} from '../server/providers.ts'
import { widget } from '../src/widget.ts'

test('defaults start completely empty with no hardcoded routes', () => {
  assert.equal(defaults.arrives.length, 0)
  assert.equal(defaults.tracks.length, 0)
  assert.equal(defaults.trips.length, 0)
  assert.equal(defaults.custom.length, 0)
  assert.deepEqual(entries(defaults), [])
})

test('single favorite stop stays centered and multi-favorite slices range', () => {
  const stops = Array.from({ length: 29 }, (_, i) => ({
    name: '정류장' + (i + 1),
    seq: i + 1,
  }))
  assert.equal(windowFor(stops, [15])[7].seq, 15)
  assert.equal(windowFor(stops, [29]).length, 15)
  assert.deepEqual(
    windowFor(stops, [5, 7]).map((s) => s.seq),
    [4, 5, 6, 7, 8],
  )
})

test('axis maps stop sequences cleanly across [0, 1]', () => {
  const stops = [
    { name: 'A', seq: 1 },
    { name: 'B', seq: 5 },
    { name: 'C', seq: 11 },
  ]
  const a = axis(stops)
  assert.equal(a.x(1), 0)
  assert.equal(a.x(11), 1)
  assert.ok(a.x(5) > 0.49 && a.x(5) < 0.51)
  assert.equal(
    approaching('5005', stops, 11, [{ seq: 5, kind: '', no: '1234' }])[0].away,
    1,
  )
})

test('GBIS arrival parser filters by selected routeIds and parses seats', () => {
  const d = {
    result: {
      busArrivalInfo: [
        {
          routeId: '228000175',
          routeName: '5005',
          staOrder: 12,
          locationNo1: 2,
          predictTime1: 3,
          remainSeatCnt1: '0',
          plateNo1: '경기78아1234',
        },
        {
          routeId: '999999999',
          routeName: '88-1',
          staOrder: 6,
          locationNo1: 1,
          predictTime1: 2,
        },
      ],
    },
  }
  const rows = parseGBISArrivals(d, new Set(['228000175']))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].line, '5005')
  assert.equal(rows[0].seat, 0)
  assert.equal(rows[0].min, 3)
})

test('Seoul arrival parser handles 곧 도착 and minute/stop strings', () => {
  const d = {
    resultList: [
      {
        busRouteId: '119900007',
        rtNm: '동작01',
        staOrd: '20',
        arrmsg1: '곧 도착',
        arrmsg2: '6분20초후[4번째 전]',
        plainNo1: '서울75사8823',
        plainNo2: '서울75사8839',
        busType1: '1',
        busType2: '0',
      },
    ],
  }
  const rows = parseSeoulArrivals(d, new Set(['119900007']))
  assert.equal(rows.length, 2)
  assert.equal(rows[0].min, 0)
  assert.equal(rows[0].kind, '저상')
  assert.equal(rows[1].min, 6)
  assert.equal(rows[1].away, 4)
})

test('arrival sorting rejects passed vehicles and keeps unknown estimates last', () => {
  const a = { line: '150', kind: '일반', no: '1', seq: 3 }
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

test('trip parser sorts by time and keeps geometry', () => {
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
})

test('dashboard widget fits nine rows and handles empty settings', () => {
  const emptyW = widget(defaults, [], '조회 07:30')
  assert.ok(emptyW.summary.includes('즐겨찾기를 추가하세요'))

  const cfg = normalizeSettings({
    arrives: [
      {
        id: 'seoul:20837',
        provider: 'seoul',
        stationId: '119900149',
        arsId: '20837',
        stationName: '노량진역',
        routes: [{ routeId: '119900007', routeName: '동작01' }],
      },
    ],
    widget: 'arrive:seoul:20837',
  })
  const w = widget(
    cfg,
    [
      {
        rows: [
          {
            line: '동작01',
            no: '8823',
            kind: '저상',
            seq: 20,
            min: 2,
            away: 1,
          },
        ],
      },
    ],
    '조회 07:30',
  )
  for (const text of [w.summary, w.detail]) {
    assert.ok(text.startsWith('조회 07:30'))
    assert.ok(text.split('\n').length <= 9)
  }
})

test('arrival favorites link matching routes without duplicating manual tracking entries', () => {
  const cfg = normalizeSettings({
    arrives: [
      {
        id: 'seoul:10000',
        provider: 'seoul',
        arsId: '10000',
        stationId: '1',
        stationName: '첫 정류장',
        routes: [{ routeId: '10', routeName: '10번', staOrder: 5 }],
      },
      {
        id: 'seoul:10001',
        provider: 'seoul',
        arsId: '10001',
        stationId: '2',
        stationName: '두 번째 정류장',
        routes: [{ routeId: '10', routeName: '10번', staOrder: 8 }],
      },
    ],
    tracks: [
      {
        id: 'seoul:10',
        provider: 'seoul',
        routeId: '10',
        routeName: '10번',
        focusStops: [{ seq: 3, name: '직접 추가' }],
      },
    ],
  })
  assert.equal(entries(cfg).filter((id) => id === 'track:seoul:10').length, 1)
  assert.deepEqual(
    trackingFavorites(cfg)[0].focusStops.map((s) => s.seq),
    [3, 5, 8],
  )
  assert.deepEqual(
    cfg.tracks[0].focusStops.map((s) => s.seq),
    [3],
  )
  cfg.tracks = []
  assert.ok(entries(cfg).includes('track:seoul:10'))
  cfg.hiddenTracks.push('seoul:10')
  assert.ok(!entries(cfg).includes('track:seoul:10'))
  assert.equal(cfg.arrives.length, 2)
})

test('the same 5005 route from Seoul and Gyeonggi retains both stops in one row', () => {
  const cfg = normalizeSettings({
    arrives: [
      {
        id: 'gg:29409',
        provider: 'gyeonggi',
        arsId: '29409',
        stationId: '228000749',
        stationName: '역북초',
        routes: [{ routeId: '228000175', routeName: '5005', staOrder: 12 }],
      },
      {
        id: 'seoul:02121',
        provider: 'seoul',
        arsId: '02121',
        stationId: '101000026',
        stationName: '서울역',
        routes: [{ routeId: '228000175', routeName: '5005' }],
      },
    ],
    tracks: [
      {
        id: 'seoul:228000175',
        provider: 'seoul',
        routeId: '228000175',
        routeName: '5005',
        focusStops: [],
      },
    ],
  })
  assert.deepEqual(
    entries(cfg).filter((id) => id.startsWith('track:')),
    ['track:gyeonggi:228000175'],
  )
  assert.equal(
    trackingEntry('track:seoul:228000175'),
    'track:gyeonggi:228000175',
  )
  assert.deepEqual(
    trackingStopSequences(trackingFavorites(cfg)[0], [
      { seq: 12, name: '역북초', arsId: '29409' },
      { seq: 55, name: '서울역', stationId: '101000026' },
    ]),
    [12, 55],
  )
})
