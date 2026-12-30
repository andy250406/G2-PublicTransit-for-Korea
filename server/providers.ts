import {
  lines,
  line,
  leg,
  ordered,
  approaching,
  anchors,
  short,
} from '../src/transit.ts'
import type {
  Vehicle,
  Line,
  Point,
  Settings,
  Trip,
  Result,
  Arrival,
  Leg,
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
  if (cache.size > 150) cache.delete(cache.keys().next().value!)
  const promise = load().catch((e) => {
    if (cache.get(key)?.promise === promise) cache.delete(key)
    throw e
  })
  cache.set(key, { until: Date.now() + ms, promise })
  return promise
}
async function json(url: string, init?: RequestInit): Promise<Row> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) })
  if (!r.ok) throw Error('교통정보 응답 오류')
  return r.json()
}
function topis(path: string, l: Line) {
  return json('https://topis.seoul.go.kr/map/busMap/' + path + '.do', {
    method: 'POST',
    headers: { Referer: 'https://topis.seoul.go.kr/map/openBusMap.do' },
    body: new URLSearchParams({
      routId: l.id === 'dj' ? '120900001' : '228000175',
      ...(path === 'getBusPosition' ? { url: '/getBusPosByRtid' } : {}),
    }),
  })
}
function gbis(cmd: string, args: Record<string, string>) {
  return json(
    'https://www.gbis.go.kr/gbis2014/schBusAPI.action?' +
      new URLSearchParams({ cmd, ...args }),
    {
      headers: {
        Referer: 'https://www.gbis.go.kr/gbis2014/schBus.action?tabCode=route',
      },
    },
  )
}
export async function catalogue() {
  await Promise.allSettled(
    ['gg', 'back', 'dj'].map((id) =>
      cached('stops' + id, 86400000, async () => {
        const l = line(id),
          r = await topis('selectBusLineStnList', l)
        const stops: Point[] = r.rows
          .map((s: Row) => ({
            name: String(s.stnName || s.name || ''),
            seq: +s.stationOrd,
            station: l.stops.find((p) => p.seq === +s.stationOrd)?.station,
          }))
          .filter(
            (s: Point) =>
              s.name &&
              !s.name.includes('미정차') &&
              s.seq > 0 &&
              (id === 'dj'
                ? s.seq <= 29
                : id === 'gg'
                  ? s.seq <= 53
                  : s.seq > 53),
          )
          .sort((a: Point, b: Point) => a.seq - b.seq)
        if (stops.length > 10)
          l.stops = stops.map((s) => ({
            ...s,
            name: s.station ? (s.seq === 12 ? '역북초' : '숭례문') : s.name,
          }))
      }),
    ),
  )
  return lines
}
function kind(v: Row) {
  return +v.lowPlate === 2 || +v.vehType === 4
    ? '2층'
    : +v.lowPlate === 1
      ? '저상'
      : ''
}
const num = (v: unknown) => (/^\d+$/.test(String(v)) ? Number(v) : undefined)
export function parseGBIS(data: Row, seq: number): Arrival[] {
  const r = data.result?.busArrivalInfo?.find(
    (v: Row) => String(v.routeId) === '228000175' && +v.staOrder === seq,
  )
  if (!r) return []
  return [1, 2].flatMap((i) => {
    const min = num(r['predictTime' + i]),
      away = num(r['locationNo' + i])
    if (min == null && away == null) return []
    return [
      {
        line: '5005',
        min,
        away,
        seq: seq - (away || 0),
        no: String(r['plateNo' + i] || '').slice(-4),
        seat: num(r['remainSeatCnt' + i]),
        kind: kind({
          lowPlate: r['lowPlate' + i],
          vehType: r['plateType' + i],
        }),
      },
    ]
  })
}
function subway(api: string, name: string) {
  if (!process.env.SUBWAY_KEY) throw Error('지하철 API 키 필요')
  return json(
    'https://swopenapi.seoul.go.kr/api/subway/' +
      encodeURIComponent(process.env.SUBWAY_KEY) +
      '/json/' +
      api +
      '/0/100/' +
      encodeURIComponent(name),
  )
}
const normalize = (s: string) => s.replace(/\(.*\)/g, '').replace(/역$/, '')
async function vehicles(l: Line): Promise<Vehicle[]> {
  return cached('vehicles' + l.id, 4800, async () => {
    if (l.rail) {
      const r = await subway('realtimePosition', l.name)
      if (!r.realtimePositionList) throw Error('열차 위치 조회 실패')
      return r.realtimePositionList.flatMap((v: Row) => {
        const s = l.stops.find(
          (s) => normalize(s.name) === normalize(v.statnNm),
        )
        return s && +v.updnLine === (l.id === 'one' ? 0 : 1)
          ? [
              {
                seq: s.seq,
                no: v.trainNo,
                kind: +v.directAt ? '급행' : '일반',
                observed: v.recptnDt,
              },
            ]
          : []
      })
    }
    const [data, types] = await Promise.all([
      topis('getBusPosition', l),
      l.id === 'dj'
        ? null
        : gbis('searchRouteJson', { routeId: '228000175' }).catch(() => null),
    ])
    if (!Array.isArray(data.rows)) throw Error('차량 정보 없음')
    return data.rows.flatMap((r: Row) => {
      const seq = +(r.sectOrd || r.lastStnOrd)
      if (seq <= 0 || !seq || seq > (l.id === 'dj' ? 29 : 85)) return []
      const v = types?.result?.realTime?.list?.find(
        (v: Row) => v.vehId && String(v.vehId) === String(r.vehId),
      )
      const stamp = String(r.dataTm || '')
      return [
        {
          seq,
          no: String(r.plainNo || '').slice(-4),
          kind: v ? kind(v) : +r.busType === 1 ? '저상' : '',
          observed: stamp.slice(8, 10) + ':' + stamp.slice(10, 12),
        },
      ]
    })
  })
}
async function arrivals(l: Line, s: Point): Promise<Arrival[]> {
  if (l.rail) {
    const d = await subway(
      'realtimeStationArrival',
      s.name === '서울역' ? s.name : normalize(s.name),
    )
    if (!d.realtimeArrivalList) throw Error('열차 도착정보 없음')
    return d.realtimeArrivalList
      .filter(
        (v: Row) =>
          String(v.subwayId) === l.rail &&
          v.updnLine === (l.id === 'one' ? '상행' : '하행') &&
          +v.arvlCd !== 2,
      )
      .map((v: Row) => ({
        line: l.name,
        kind: v.btrainSttus + ' ' + v.bstatnNm + '행',
        no: v.btrainNo,
        seq: s.seq,
        min:
          +v.barvlDt > 0
            ? Math.ceil(+v.barvlDt / 60)
            : +v.arvlCd === 1
              ? 0
              : undefined,
        away: num(String(v.arvlMsg2).match(/(\d+)번째/)?.[1]),
      }))
  }
  if (s.station) {
    const records = await gbis('searchBusStationJson', { stationId: s.station })
      .then((r) => parseGBIS(r, s.seq))
      .catch(() => [])
    if (records.length) return records
  }
  return approaching(l, s.seq, await vehicles(l))
}
function odsay(method: string, params: Record<string, string>) {
  const key = process.env.ODSAY_KEY
  if (!key) throw Error('경로 API 키 필요')
  return json(
    'https://api.odsay.com/v1/api/' +
      method +
      '?' +
      new URLSearchParams({ ...params, apiKey: key }),
  )
}
async function coordinates(name: string) {
  return cached('coord' + name, 86400000, async () => {
    const list =
      (
        await odsay('searchStation', {
          stationName: name === '역북초' ? '역북초.벽산블루밍' : name,
        })
      ).result?.station ?? []
    const matches = list.filter(
      (s: Row) =>
        s.x &&
        s.y &&
        s.stationName?.startsWith(name) &&
        +s.x > 126 &&
        +s.x < 128 &&
        +s.y > 36.8 &&
        +s.y < 38.4,
    )
    if (!matches.length) throw Error('정류장 좌표 없음')
    const s = matches[0]
    return [String(s.x), String(s.y)]
  })
}
export function parseTrips(r: Row): Trip[] {
  if (!Array.isArray(r.result?.path)) throw Error('경로 조회 실패')
  return r.result.path
    .map((p: Row) => {
      const legs: Leg[] = p.subPath
        .map((s: Row, i: number) => {
          const lane = s.lane?.[0]
          const label =
            lane?.busNo || lane?.name?.replace('수도권 ', '') || '도보'
          const out = leg(
            label,
            [
              s.startName || p.subPath[i - 1]?.endName || '출발',
              s.endName || p.subPath[i + 1]?.startName || '목적지',
            ],
            +s.sectionTime,
            s.way,
          )
          if (s.passStopList?.stations?.length > 1)
            out.stops = s.passStopList.stations.map((q: Row, i: number) => ({
              name: q.stationName,
              seq: i + 1,
              lon: +q.x,
              lat: +q.y,
            }))
          return out
        })
        .filter((l: Leg) => l.label !== '도보' || l.minutes > 0)
      return {
        minutes: +p.info.totalTime,
        legs,
        transfers: Math.max(
          0,
          legs.filter((l) => l.label !== '도보').length - 1,
        ),
      }
    })
    .filter((t: Trip) => t.legs.length)
    .sort((a: Trip, b: Trip) => a.minutes - b.minutes)
}
export async function live(id: string, cfg: Settings): Promise<Result> {
  const [mode, key] = id.split(':')
  if (mode === 'track') return { cars: await vehicles(line(key)) }
  if (mode === 'trip') {
    const [a, b] = key.split('>')
    const [[SX, SY], [EX, EY]] = await Promise.all([
      coordinates(a),
      coordinates(b),
    ])
    const trips = await cached('path' + key, 60000, async () =>
      parseTrips(await odsay('searchPubTransPathT', { SX, SY, EX, EY })),
    )
    return { trips }
  }
  const tasks = lines.flatMap((l) =>
    anchors(l, cfg.pins)
      .filter((s) => s.name === key)
      .map((s) => cached('arr' + l.id + s.seq, 4800, () => arrivals(l, s))),
  )
  const results = await Promise.allSettled(tasks)
  const ok = results.filter((r) => r.status === 'fulfilled')
  if (!ok.length) throw Error(short(key) + ' 조회 실패')
  return {
    rows: ordered(ok.flatMap((r) => r.value)),
    warning: ok.length < tasks.length ? '일부 노선 조회 실패' : undefined,
  }
}
