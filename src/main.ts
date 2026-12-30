import {
  trackKey,
  trackingEntry,
  trackingFavorites,
  trackingStopSequences,
} from './transit.ts'
import './style.css'
import {
  defaultFonts,
  defaults,
  distanceMeters,
  entries,
  entryId,
  locate,
  modes,
  normalizeSettings,
  parseEntryId,
  short,
  title,
  windowFor,
} from './transit.ts'
import type {
  FontSizes,
  Mode,
  PassingRoute,
  Point,
  Result,
  RouteSearchResult,
  Settings,
  StationSearchResult,
  TrackFav,
  Trip,
  TripEndpoint,
  TripFav,
} from './transit.ts'
import { widget } from './widget.ts'
import type { WidgetResponse } from './widget.ts'
import { drawWidgetPreview } from './widget-preview.ts'
import { draw, heading } from './hud.ts'
import type { Screen } from './hud.ts'
import {
  bridge,
  connect,
  currentPosition,
  display,
  location,
} from './glasses.ts'
import type { Action } from './glasses.ts'

const el = (id: string) => document.getElementById(id)!
const inputEl = (id: string) => el(id) as HTMLInputElement
const canvas = document.querySelector('canvas')!
const api = import.meta.env.VITE_TRANSIT_URL || ''
const hasServer = !!api || import.meta.env.DEV

let cfg: Settings = structuredClone(defaults)
let mode: Mode = 'arrive'
let view: 'root' | 'list' | 'detail' = 'detail'
let id = ''
let choice = 0
let page = 0
let data: Result = {}
let guide: Screen['guide']
let updated = 0
let loading = false
let active = true
let stopGps: (() => void) | undefined
let generation = 0
let alertKey = ''
let msg = ''
let gpsMsg = ''
let lastGPS = 0

// Per-menu search UI state
let arriveQuery = ''
let arriveStations: StationSearchResult[] = []
let arriveSearching = false
let arriveSearched = false
let arriveSearchMessage = ''
let arrivePosition: { lat: number; lon: number } | undefined
let arriveSearchVersion = 0
let expandedStationKey = ''
let expandedPassing: PassingRoute[] = []
let loadingPassing = false

let trackQuery = ''
let trackRoutes: RouteSearchResult[] = []
let trackSearching = false
let expandedRouteKey = ''
let expandedRouteStops: Point[] = []
let expandedRouteTurn: number | undefined
let selectedFocusSeqs = new Set<number>()
let loadingStops = false

let tripFromQuery = ''
let tripToQuery = ''
let tripFromResults: StationSearchResult[] = []
let tripToResults: StationSearchResult[] = []
let tripFromPicked: TripEndpoint | null = null
let tripToPicked: TripEndpoint | null = null
let tripResults: Trip[] = []
let tripSearchLoading = false
let tripSearchMessage = ''
let tripSearchVersion = 0

function clearTripResults() {
  tripSearchVersion++
  tripResults = []
  tripSearchLoading = false
  tripSearchMessage = ''
}

let tripSearching: '' | 'from' | 'to' = ''

let googleQuery = ''
let googleDraft: { destination: string; results: Trip[] } | undefined
let googleStatus = ''
let googleSearching = false

async function requestGoogleRoutes(destination: string): Promise<Result> {
  const origin = await currentPosition()
  return apiPost('/api/transit/routes', { origin, destination })
}

function selectedTripFavorite() {
  const [kind, key] = parseEntryId(id)
  return kind === 'trip' ? cfg.trips.find((item) => item.id === key) : undefined
}

async function searchSavedGoogleRoute() {
  const saved = selectedTripFavorite()
  if (saved?.googleRank == null || loading || view !== 'detail') return
  const current = generation
  loading = true
  data = { warning: '현재 위치 및 경로 검색 중…' }
  msg = ''
  render()
  renderFavorites()
  try {
    const result = await requestGoogleRoutes(saved.to.name)
    if (current !== generation) return
    const routes = result.trips || []
    const rank = routes.findIndex(
      (route) => route.googleRank === saved.googleRank,
    )
    data = result
    choice = Math.max(0, rank)
    if (rank < 0 && routes.length)
      msg = '저장한 순서의 경로가 없어 첫 경로를 표시합니다'
    updated = routes.length ? Date.now() : 0
  } catch (error) {
    if (current === generation)
      data = {
        warning:
          error instanceof Error ? error.message : 'Google 경로 검색 실패',
      }
  } finally {
    if (current === generation) {
      loading = false
      render()
      renderFavorites()
    }
  }
}

let customFilter = ''

function clock() {
  return new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul' })
}

function btn(label: string, click: () => void, cls = '') {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = label
  b.className = cls
  b.onclick = click
  return b
}

const modesList = Object.keys(modes) as Mode[]

const byMode = (m: Mode) =>
  m === 'custom'
    ? cfg.custom
    : entries(cfg).filter((e) => e.startsWith(m + ':'))

const list = () => byMode(mode)

function message(t: string) {
  el('saved').textContent = t
}

const labelOf = (v: string) =>
  v === 'custom'
    ? '사용자 지정 바로보기'
    : modes[parseEntryId(v)[0]] + ' · ' + title(v, cfg)

function selectionPayload(target: string) {
  const items = target === 'custom' ? cfg.custom.slice(0, 4) : [target]
  const arriveIds = new Set(
    items.filter((v) => v.startsWith('arrive:')).map((v) => v.slice(7)),
  )
  const trackIds = new Set(
    items.filter((v) => v.startsWith('track:')).map((v) => v.slice(6)),
  )
  const tripIds = new Set(
    items.filter((v) => v.startsWith('trip:')).map((v) => v.slice(5)),
  )
  return JSON.stringify({
    widget: target,
    arrives: cfg.arrives.filter((a) => arriveIds.has(a.id)),
    tracks: trackingFavorites(cfg).filter((t) => trackIds.has(t.id)),
    trips: cfg.trips
      .filter((t) => tripIds.has(t.id))
      .map((t) =>
        t.journey
          ? {
              id: t.id,
              from: { name: t.from.name },
              to: { name: t.to.name },
              journey: {
                minutes: t.journey.minutes,
                transfers: t.journey.transfers,
                legs: t.journey.legs.map(({ label, minutes }) => ({
                  label,
                  minutes,
                  stops: [],
                })),
              },
            }
          : t,
      ),
    custom: target === 'custom' ? items : [],
    live: true,
  })
}

let storage = Promise.resolve()
function save() {
  const json = JSON.stringify(cfg)
  const sel = selectionPayload(cfg.widget)
  try {
    localStorage.setItem('preferences_v2', json)
  } catch {
    message('브라우저 저장 실패')
  }
  if (bridge) {
    storage = storage
      .then(async () => {
        const preferencesSaved = await bridge!.setLocalStorage(
          'preferences_v2',
          json,
        )
        const widgetSaved = await bridge!.setLocalStorage(
          'transitSelection',
          sel,
        )
        el('widgetStatus').textContent = widgetSaved
          ? '위젯 대상이 Even 앱에 저장됐습니다.'
          : '위젯 대상을 Even 앱에 저장하지 못했습니다.'
        if (!preferencesSaved) throw Error()
        message('안경 설정 저장됨')
      })
      .catch(() => message('Even 앱 설정 저장 실패'))
  }
}

function restore(v: string) {
  try {
    if (!v || v === '{}') return
    cfg = normalizeSettings(JSON.parse(v))
  } catch {
    message('저장된 설정을 읽지 못했습니다')
  }
}

function clean() {
  const all = entries(cfg)
  cfg.custom = [...new Set(cfg.custom.map(trackingEntry))].filter((e) =>
    all.includes(e),
  )
  cfg.widget = trackingEntry(cfg.widget)
  if (
    !all.includes(cfg.widget) &&
    !(cfg.widget === 'custom' && cfg.custom.length)
  ) {
    cfg.widget = all[0] || ''
  }
}

function stopGuide() {
  stopGps?.()
  stopGps = undefined
  guide = undefined
  gpsMsg = ''
  lastGPS = 0
}

function change(m: Mode, next?: string, root = false) {
  stopGuide()
  generation++
  loading = false
  updated = 0
  data = {}
  choice = page = 0
  msg = ''
  mode = m
  view = root ? 'root' : next ? 'detail' : 'list'
  id = next || ''
  if (next) void refresh()
  phone()
  render()
}

function openInitial() {
  clean()
  renderWidgetPanel()
  renderSettingsPanel()
  if (cfg.start && cfg.custom.length) {
    change('custom', cfg.custom[0])
  } else {
    change(mode, undefined, true)
  }
}

function goMode(m: Mode) {
  const items = byMode(m)
  change(m, items[0])
}

function showAlert() {
  if (!cfg.alert || !data.rows) return
  const a = data.rows.find((r) => r.away === 1)
  if (!a) {
    alertKey = ''
    return
  }
  const key = id + a.line + a.no
  msg = a.line + ' · 한 정거장 전'
  if (alertKey !== key) {
    alertKey = key
    navigator.vibrate?.([140, 90, 140])
  }
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!hasServer) throw Error('실시간 API 서버 주소가 설정되지 않았습니다')
  const res = await fetch(api + path, {
    signal: AbortSignal.timeout(22000),
    cache: 'no-store',
    ...init,
  })
  if (
    [404, 405].includes(res.status) &&
    ['/api/search/nearby', '/api/transit/routes'].includes(path)
  ) {
    throw Error('최신 교통 서버 배포가 필요합니다')
  }
  if (!res.ok) {
    const response = await res.json().catch(() => null)
    throw Error(response?.error || '서버 오류 (' + res.status + ')')
  }
  return res.json()
}

function apiGet<T>(path: string, params: Record<string, string>): Promise<T> {
  return apiRequest(path + '?' + new URLSearchParams(params))
}

function apiPost<T>(path: string, body: unknown): Promise<T> {
  return apiRequest(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function refresh() {
  if (view !== 'detail' || !id || loading || guide || !active) return
  if (!hasServer) {
    data = { warning: 'API 서버 연결 필요' }
    render()
    return
  }
  const saved = selectedTripFavorite()
  if (saved?.googleRank != null) {
    const routes =
      googleDraft?.destination === saved.to.name ? googleDraft.results : []
    data = routes.length
      ? { trips: routes }
      : { warning: '탭하면 현재 위치에서 경로를 검색합니다' }
    choice = Math.max(
      0,
      routes.findIndex((route) => route.googleRank === saved.googleRank),
    )
    render()
    renderFavorites()
    return
  }
  const current = generation
  loading = true
  try {
    const next = saved?.journey
      ? { trips: [saved.journey] }
      : await apiGet<Result>('/api/status', { selection: selectionPayload(id) })
    if (current !== generation || guide) return
    if (id.startsWith('trip:') && next.trips) {
      if (!saved?.journey && (saved?.routeId || saved?.routeName)) {
        next.trips = next.trips.filter((trip) =>
          saved.routeId && trip.routeId
            ? trip.routeId === saved.routeId
            : trip.legs[0]?.label === saved.routeName,
        )
        if (!next.trips.length && !next.warning)
          next.warning = '저장한 경로를 찾을 수 없습니다'
      }
    }
    data = next
    msg = next.warning || ''
    if (!saved?.journey && (next.rows || next.cars || next.trips))
      updated = Date.now()
    page = page % pageCount()
    if (data.trips && choice >= data.trips.length) choice = 0
    showAlert()
  } catch {
    if (current === generation) {
      data = { warning: '서버 연결 실패' }
      msg = 'API 서버 연결을 확인하세요'
    }
  } finally {
    if (current === generation) {
      loading = false
      render()
      renderFavorites()
    }
  }
}

function pageCount() {
  if (data.rows) return Math.max(1, Math.ceil((data.rows.length - 1) / 3))
  if (data.cars) {
    const [, key] = parseEntryId(id)
    const fav = trackingFavorites(cfg).find((t) => t.id === key)
    const stops = windowFor(
      data.stops || [],
      trackingStopSequences(fav, data.stops || []),
    )
    const visible = stops.length
      ? data.cars.filter(
          (c) => c.seq >= stops[0].seq && c.seq <= stops.at(-1)!.seq,
        )
      : data.cars
    return Math.max(1, Math.ceil(visible.length / 2))
  }
  return 1
}

function render(clockOnly = false) {
  const menu =
    view === 'root'
      ? modesList.map((m) => modes[m])
      : view === 'list' && list().length
        ? list().map((v) => title(v, cfg))
        : undefined
  const isCustom = mode === 'custom' && view === 'detail' && !!id
  let hint =
    view === 'detail' && id
      ? '탭 새로고침  ·  두 번 탭 뒤로'
      : view === 'root'
        ? '스크롤 이동  ·  탭 선택  ·  두 번 탭 종료'
        : list().length
          ? '스크롤 이동  ·  탭 선택  ·  두 번 탭 뒤로'
          : '휴대폰에서 즐겨찾기를 추가하세요'
  if (isCustom) {
    hint =
      cfg.custom.indexOf(id) +
      1 +
      ' / ' +
      cfg.custom.length +
      '    스크롤 넘기기  ·  탭 열기'
  } else if (data.trips?.length) {
    hint = '스크롤 경로 선택  ·  탭 안내 시작'
  } else if (view === 'detail' && id && pageCount() > 1) {
    hint = page + 1 + ' / ' + pageCount() + '    스크롤 더 보기  ·  탭 새로고침'
  }
  if (guide) {
    const stops = guide.trip.legs[guide.index].stops
    if (lastGPS && Date.now() - lastGPS > 12000) guide.gps = false
    hint =
      (gpsMsg ? gpsMsg + '  ·  ' : '') +
      (guide.seq >= stops.at(-1)!.seq
        ? guide.index === guide.trip.legs.length - 1
          ? '탭 안내 종료'
          : '탭 다음 구간'
        : '탭 다음 정류장  ·  두 번 탭 뒤로')
  }

  draw(canvas, {
    cfg,
    id,
    data,
    menu,
    guide,
    heading:
      view === 'root'
        ? '대중교통'
        : view === 'list'
          ? modes[mode]
          : guide
            ? '이동 안내'
            : heading(id, cfg),
    clock: clock(),
    age: updated ? Math.floor((Date.now() - updated) / 1000) : -1,
    choice,
    page,
    hint: msg || hint,
    savedJourney: cfg.trips.some(
      (item) => item.journey && entryId('trip', item.id) === id,
    ),
  })
  el('notice').textContent =
    (id ? title(id, cfg) + '  ·  ' : '') + (msg || hint)
  void display(canvas, statusText, clockOnly).catch(() =>
    statusText('전송 오류'),
  )
}

function startLeg(index: number) {
  if (!guide) return
  const current = guide.trip.legs[index]
  guide.index = index
  guide.seq = current.stops[0].seq
  guide.gps = false
  if (current.label !== '도보' && !current.stops.some((p) => p.lat)) {
    gpsMsg = '좌표 없음'
  } else {
    gpsMsg = ''
  }
}

function startTrip() {
  const trip = data.trips?.[choice]
  if (!trip) return
  msg = ''
  guide = { trip, index: 0, seq: 0, gps: false }
  startLeg(0)
  const session = guide
  let alerted = false
  if (bridge) {
    void location((lat, lon) => {
      if (guide !== session) return
      const leg = trip.legs[guide.index]
      if (trip.googleRank != null && leg.label !== '도보') return
      const stops = leg.stops
      const p = locate(stops, lat, lon)
      if (p == null) {
        guide.gps = false
        return
      }
      lastGPS = Date.now()
      guide.gps = true
      if (stops.filter((s) => s.seq > p).length === 1 && !alerted) {
        alerted = true
        navigator.vibrate?.([180, 100, 180])
      }
      if (stops.filter((s) => s.seq > p).length > 1) alerted = false
      guide.seq = Math.max(
        guide.seq,
        p > stops.at(-1)!.seq - 0.06 ? stops.at(-1)!.seq : p,
      )
      render()
    })
      .then((fn) => {
        if (session === guide) stopGps = fn
        else fn()
      })
      .catch(() => {
        if (session === guide) gpsMsg = '위치 권한 확인'
      })
  }
}

function act(key: Action) {
  const d = key === 'up' ? -1 : 1
  const wrap = (index: number, n: number) => (index + d + n) % Math.max(n, 1)
  if (key === 'back') {
    if (view === 'root') {
      void bridge?.shutDownPageContainer(0)
      return
    }
    if (guide) {
      stopGuide()
      void refresh()
    } else if (view === 'detail' && mode !== 'custom') {
      return change(mode)
    } else {
      return change(mode, undefined, true)
    }
  } else if (guide) {
    const stops = guide.trip.legs[guide.index].stops
    if (key === 'pick' && guide.seq >= stops.at(-1)!.seq) {
      if (guide.index + 1 < guide.trip.legs.length) startLeg(guide.index + 1)
      else {
        stopGuide()
        msg = '목적지 도착 · 안내 종료'
      }
    } else {
      const at = guide.seq
      const next =
        d === 1
          ? stops.find((p) => p.seq > at)
          : stops.findLast((p) => p.seq < at)
      guide.seq = next?.seq ?? at
      guide.gps = false
    }
  } else if (view !== 'detail') {
    if (key === 'pick') {
      if (view === 'root') return change(modesList[choice])
      if (list()[choice]) return change(mode, list()[choice])
    } else {
      choice = wrap(choice, view === 'root' ? 4 : list().length)
    }
  } else if (mode === 'custom') {
    if (key === 'pick') return change(parseEntryId(id)[0], id)
    return change('custom', list()[wrap(list().indexOf(id), list().length)])
  } else if (data.trips?.length) {
    if (key === 'pick') startTrip()
    else choice = wrap(choice, data.trips.length)
  } else if (key === 'pick') {
    if (selectedTripFavorite()?.googleRank != null)
      void searchSavedGoogleRoute()
    else void refresh()
  } else {
    page = wrap(page, pageCount())
  }
  render()
  renderFavorites()
}

function commitChange(selectId?: string) {
  clean()
  save()
  renderWidgetPanel()
  const items = list()
  if (selectId && items.includes(selectId)) {
    change(mode, selectId)
  } else if (id && items.includes(id)) {
    phone()
    void refresh()
  } else {
    change(mode, items[0])
  }
}

function renderFavorites() {
  const items = list()
  el('listTitle').textContent = modes[mode] + ' 즐겨찾기'
  el('listCount').textContent = String(items.length)

  const nodes: HTMLElement[] = []
  const google = selectedTripFavorite()
  if (mode === 'trip' && google?.googleRank != null && !guide) {
    const search = btn(
      loading ? '경로 검색 중…' : '현재 위치에서 다시 검색',
      () => void searchSavedGoogleRoute(),
      'item',
    )
    search.disabled = loading
    nodes.push(search)
  }
  if (
    (guide?.trip.googleRank != null ||
      data.trips?.some((t) => t.googleRank != null)) &&
    mode === 'trip'
  ) {
    const source = document.createElement('small')
    source.textContent = 'Google Maps'
    nodes.push(source)
  }

  if (guide) {
    const item = guide.trip.legs[guide.index]
    const bar = document.createElement('div')
    bar.className = 'item active'
    const info = document.createElement('div')
    info.className = 'item-main'
    const label = document.createElement('span')
    label.className = 'item-title'
    label.textContent =
      item.label +
      ' · ' +
      short(item.stops[0].name, 10) +
      ' → ' +
      short(item.stops.at(-1)!.name, 10)
    const duration = document.createElement('small')
    duration.textContent = '예상 ' + item.minutes + '분'
    info.append(label, duration)
    bar.append(
      info,
      btn(
        '다음 구간',
        () => {
          guide!.seq = item.stops.at(-1)!.seq
          act('pick')
        },
        'primary-btn',
      ),
    )
    nodes.push(bar)
  } else if (data.trips?.length && mode === 'trip') {
    data.trips.forEach((t, i) => {
      const row = document.createElement('div')
      row.className = 'item' + (choice === i ? ' active' : '')
      const main = document.createElement('div')
      main.className = 'item-main'
      main.onclick = () => {
        choice = i
        render()
        renderFavorites()
      }
      const sp = document.createElement('span')
      sp.className = 'item-title'
      sp.textContent =
        (cfg.trips.some((saved) => saved.journey === t) ? '저장 경로 · ' : '') +
        t.minutes +
        '분 · ' +
        t.legs.map((l) => l.label).join(' → ')
      main.append(sp)
      row.append(
        main,
        btn(
          '안내 시작',
          () => {
            choice = i
            startTrip()
            renderFavorites()
            render()
          },
          'primary-btn',
        ),
      )
      nodes.push(row)
    })
  }

  items.forEach((v, idx) => {
    const row = document.createElement('div')
    row.className = 'item' + (v === id ? ' active' : '')

    const main = document.createElement('div')
    main.className = 'item-main'
    main.onclick = () => change(mode, v)

    const sp = document.createElement('span')
    sp.className = 'item-title'
    sp.textContent = title(v, cfg)
    main.append(sp)

    const [entryMode, key] = parseEntryId(v)
    if (entryMode === 'arrive') {
      const fav = cfg.arrives.find((a) => a.id === key)
      if (fav) {
        const sub = document.createElement('small')
        sub.textContent =
          (fav.provider === 'seoul' ? '서울' : '경기') +
          (fav.direction ? ' · ' + fav.direction : '')
        main.append(sub)
        if (fav.routes.length) {
          const chips = document.createElement('div')
          chips.className = 'chip-list'
          fav.routes.forEach((r) => {
            const ch = document.createElement('span')
            ch.className = 'chip'
            ch.textContent = r.routeName
            chips.append(ch)
          })
          main.append(chips)
        }
      }
    } else if (entryMode === 'track') {
      const fav = trackingFavorites(cfg).find((t) => t.id === key)
      if (fav) {
        const sub = document.createElement('small')
        sub.textContent =
          (fav.provider === 'seoul' ? '서울' : '경기') +
          (fav.focusStops.length
            ? ' · ★ ' + fav.focusStops.map((s) => short(s.name, 8)).join(', ')
            : fav.startName
              ? ' · ' +
                short(fav.startName, 8) +
                ' ↔ ' +
                short(fav.endName || '', 8)
              : '')
        main.append(sub)
      }
    } else if (mode === 'custom') {
      const sub = document.createElement('small')
      sub.textContent = modes[entryMode]
      main.append(sub)
    }

    const actions = document.createElement('div')
    actions.className = 'item-actions'
    if (mode === 'custom') {
      if (idx > 0) {
        actions.append(
          btn('↑', () => {
            cfg.custom.splice(idx, 1)
            cfg.custom.splice(idx - 1, 0, v)
            commitChange(v)
          }),
        )
      }
      if (idx < items.length - 1) {
        actions.append(
          btn('↓', () => {
            cfg.custom.splice(idx, 1)
            cfg.custom.splice(idx + 1, 0, v)
            commitChange(v)
          }),
        )
      }
    }
    actions.append(
      btn(
        '삭제',
        () => {
          if (mode === 'custom') {
            cfg.custom = cfg.custom.filter((x) => x !== v)
          } else if (entryMode === 'arrive') {
            cfg.arrives = cfg.arrives.filter((a) => a.id !== key)
          } else if (entryMode === 'track') {
            cfg.tracks = cfg.tracks.filter(
              (t) => trackKey(t.provider, t.routeId) !== key,
            )
            if (!cfg.hiddenTracks.includes(key)) cfg.hiddenTracks.push(key)
          } else if (entryMode === 'trip') {
            cfg.trips = cfg.trips.filter((t) => t.id !== key)
          }
          commitChange()
        },
        'danger-btn',
      ),
    )

    row.append(main, actions)
    nodes.push(row)
  })

  if (!nodes.length) {
    const empty = document.createElement('div')
    empty.className = 'empty-msg'
    empty.textContent =
      '등록된 ' +
      modes[mode] +
      ' 즐겨찾기가 없습니다. 아래에서 검색해 추가하세요.'
    nodes.push(empty)
  }

  el('list').replaceChildren(...nodes)
}

function toggleArriveRoute(station: StationSearchResult, route: PassingRoute) {
  const favId = station.provider + ':' + (station.arsId || station.stationId)
  let fav = cfg.arrives.find((a) => a.id === favId)
  if (!fav) {
    fav = {
      id: favId,
      provider: station.provider,
      stationId: station.stationId,
      arsId: station.arsId,
      stationName: station.name,
      direction: station.direction,
      routes: [],
    }
    cfg.arrives.push(fav)
  }
  const exists = fav.routes.some((r) => r.routeId === route.routeId)
  if (exists) {
    fav.routes = fav.routes.filter((r) => r.routeId !== route.routeId)
    if (!fav.routes.length) {
      cfg.arrives = cfg.arrives.filter((a) => a.id !== favId)
    }
  } else {
    fav.routes.push({
      routeId: route.routeId,
      routeName: route.routeName,
      staOrder: route.staOrder,
      direction: route.direction,
    })
  }
  if (!exists) {
    const trackId = trackKey(station.provider, route.routeId)
    cfg.hiddenTracks = cfg.hiddenTracks.filter(
      (id) => trackingEntry('track:' + id) !== 'track:' + trackId,
    )
  }
  commitChange(entryId('arrive', favId))
}

function renderArriveAdder(box: HTMLElement) {
  el('adderTitle').textContent = '정류장 검색 후 버스 추가 (서울 · 경기)'
  const bar = document.createElement('form')
  bar.className = 'search-bar'
  const inp = document.createElement('input')
  inp.type = 'search'
  inp.placeholder = '정류장명 또는 정류장 번호 (예: 노량진역, 20837, 역북초)'
  inp.value = arriveQuery
  inp.oninput = () => (arriveQuery = inp.value)
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.className = 'primary-btn'
  submit.textContent = arriveSearching ? '검색 중…' : '검색'
  submit.disabled = arriveSearching
  async function searchStops(nearby: boolean) {
    const q = inp.value.trim()
    if ((!q && !nearby) || arriveSearching) return
    const version = ++arriveSearchVersion
    arriveSearching = true
    arriveSearched = true
    arriveSearchMessage = ''
    arriveStations = []
    arrivePosition = undefined
    expandedStationKey = ''
    expandedPassing = []
    renderAdder()
    try {
      if (nearby) {
        const origin = await currentPosition()
        arrivePosition = origin
        arriveStations = await apiPost<StationSearchResult[]>(
          '/api/search/nearby',
          origin,
        )
        if (!arriveStations.length)
          arriveSearchMessage = '1 km 이내에 조회 가능한 정류장이 없습니다'
      } else {
        // Name/number search still works when location permission is unavailable.
        void currentPosition()
          .then((position) => {
            if (version !== arriveSearchVersion) return
            arrivePosition = position
            if (mode === 'arrive' && !arriveSearching) renderAdder()
          })
          .catch(() => {})
        arriveStations = await apiGet<StationSearchResult[]>(
          '/api/search/stations',
          { q },
        )
      }
    } catch (error) {
      arriveSearchMessage =
        error instanceof Error ? error.message : '정류장 검색 실패'
    } finally {
      arriveSearching = false
      renderAdder()
    }
  }
  bar.onsubmit = (event) => {
    event.preventDefault()
    void searchStops(false)
  }
  const nearby = btn(
    '내 주변 정류장',
    () => void searchStops(true),
    'ghost-btn',
  )
  nearby.disabled = arriveSearching
  bar.append(inp, submit)
  box.append(bar, nearby)

  if (!arriveStations.length) {
    if (arriveSearched && !arriveSearching) {
      const p = document.createElement('div')
      p.className = 'empty-msg'
      p.setAttribute('role', 'status')
      p.textContent = arriveSearchMessage || '검색 결과가 없습니다.'
      box.append(p)
    }
    return
  }

  const resWrap = document.createElement('div')
  resWrap.className = 'search-results'

  const distance = (stop: StationSearchResult) =>
    stop.distanceM ??
    (arrivePosition ? distanceMeters(arrivePosition, stop) : undefined)
  const nearest = [...arriveStations].sort(
    (a, b) => (distance(a) ?? Infinity) - (distance(b) ?? Infinity),
  )
  nearest.forEach((st) => {
    const key = st.provider + ':' + (st.arsId || st.stationId)
    const row = document.createElement('div')
    row.className = 'search-row'

    const head = document.createElement('div')
    head.className = 'search-row-head'
    head.onclick = async () => {
      if (expandedStationKey === key) {
        expandedStationKey = ''
        expandedPassing = []
        renderAdder()
        return
      }
      expandedStationKey = key
      expandedPassing = []
      loadingPassing = true
      renderAdder()
      try {
        expandedPassing = await apiGet<PassingRoute[]>('/api/station/routes', {
          provider: st.provider,
          stationId: st.stationId,
          arsId: st.arsId,
        })
      } catch {
        expandedPassing = []
        message('경유 버스 목록 조회 실패')
      } finally {
        loadingPassing = false
        renderAdder()
      }
    }

    const badge = document.createElement('span')
    badge.className = 'badge ' + st.provider
    badge.textContent = st.provider === 'seoul' ? '서울' : st.region || '경기'

    const info = document.createElement('div')
    const nm = document.createElement('div')
    nm.style.fontWeight = '600'
    nm.textContent = st.name
    const meta = document.createElement('small')
    meta.textContent =
      (st.arsId ? '번호 ' + st.arsId : 'ID ' + st.stationId) +
      (st.direction ? ' · ' + st.direction : '')
    const meters = distance(st)
    if (meters != null)
      meta.textContent += ' · ' + meters.toLocaleString('ko-KR') + ' m'
    info.append(nm, meta)

    const chevron = document.createElement('span')
    chevron.textContent = expandedStationKey === key ? '▾' : '▸'

    head.append(badge, info, chevron)
    row.append(head)

    if (expandedStationKey === key) {
      const sub = document.createElement('div')
      sub.className = 'sub-panel'
      if (loadingPassing) {
        sub.textContent = '경유 버스 불러오는 중…'
      } else if (!expandedPassing.length) {
        sub.textContent = '표시할 경유 버스가 없습니다.'
      } else {
        const sl = document.createElement('div')
        sl.className = 'sub-list'
        const existingFav = cfg.arrives.find((a) => a.id === key)
        expandedPassing.forEach((rt) => {
          const added = !!existingFav?.routes.some(
            (r) => r.routeId === rt.routeId,
          )
          const si = document.createElement('div')
          si.className = 'sub-item'
          const left = document.createElement('div')
          const rn = document.createElement('strong')
          rn.textContent = rt.routeName
          const sm = document.createElement('small')
          sm.textContent = [
            rt.direction ? rt.direction + ' 방면' : '',
            rt.arrmsg,
          ]
            .filter(Boolean)
            .join(' · ')
          left.append(rn, sm)
          const addBtn = btn(
            added ? '✓ 추가됨' : '+ 즐겨찾기',
            () => toggleArriveRoute(st, rt),
            added ? 'added' : 'primary-btn',
          )
          si.append(left, addBtn)
          sl.append(si)
        })
        sub.append(sl)
      }
      row.append(sub)
    }

    resWrap.append(row)
  })

  box.append(resWrap)
}

function renderTrackAdder(box: HTMLElement) {
  el('adderTitle').textContent = '버스 노선 검색 후 추가 (서울 · 경기)'
  const bar = document.createElement('form')
  bar.className = 'search-bar'
  const inp = document.createElement('input')
  inp.type = 'search'
  inp.placeholder = '버스 번호 검색 (예: 동작13, 5005, 150)'
  inp.value = trackQuery
  inp.oninput = () => (trackQuery = inp.value)
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.className = 'primary-btn'
  submit.textContent = trackSearching ? '검색 중…' : '검색'
  submit.disabled = trackSearching
  bar.onsubmit = async (e) => {
    e.preventDefault()
    const q = inp.value.trim()
    if (!q) return
    trackQuery = q
    trackSearching = true
    expandedRouteKey = ''
    expandedRouteStops = []
    selectedFocusSeqs.clear()
    renderAdder()
    try {
      trackRoutes = await apiGet<RouteSearchResult[]>('/api/search/routes', {
        q,
      })
    } catch {
      trackRoutes = []
      message('버스 노선 검색 실패')
    } finally {
      trackSearching = false
      renderAdder()
    }
  }
  bar.append(inp, submit)
  box.append(bar)

  if (!trackRoutes.length) {
    if (trackQuery && !trackSearching) {
      const p = document.createElement('div')
      p.className = 'empty-msg'
      p.textContent = '검색된 버스 노선이 없습니다.'
      box.append(p)
    }
    return
  }

  const resWrap = document.createElement('div')
  resWrap.className = 'search-results'
  const uniqueRoutes = new Map<string, RouteSearchResult>()
  for (const route of trackRoutes) {
    const key = trackKey(route.provider, route.routeId)
    if (!uniqueRoutes.has(key) || key.startsWith(route.provider + ':'))
      uniqueRoutes.set(key, route)
  }
  uniqueRoutes.forEach((rt, key) => {
    const [provider, routeId] = key.split(':') as [
      RouteSearchResult['provider'],
      string,
    ]
    const row = document.createElement('div')
    row.className = 'search-row'

    const head = document.createElement('div')
    head.className = 'search-row-head'
    head.onclick = async () => {
      if (expandedRouteKey === key) {
        expandedRouteKey = ''
        expandedRouteStops = []
        renderAdder()
        return
      }
      expandedRouteKey = key
      expandedRouteStops = []
      selectedFocusSeqs.clear()
      const existing = trackingFavorites(cfg).find((t) => t.id === key)
      loadingStops = true
      renderAdder()
      try {
        const res = await apiGet<{ stops: Point[]; turnSeq?: number }>(
          '/api/route/stops',
          { provider, routeId },
        )
        if (expandedRouteKey !== key) return
        expandedRouteStops = res.stops.filter((s) => !s.isPass)
        expandedRouteTurn = res.turnSeq
        selectedFocusSeqs = new Set(
          trackingStopSequences(existing, expandedRouteStops),
        )
      } catch {
        if (expandedRouteKey !== key) return
        expandedRouteStops = []
        message('정류장 목록 조회 실패')
      } finally {
        if (expandedRouteKey === key) {
          loadingStops = false
          renderAdder()
        }
      }
    }

    const badge = document.createElement('span')
    badge.className = 'badge ' + rt.provider
    badge.textContent = rt.provider === 'seoul' ? '서울' : rt.region || '경기'

    const info = document.createElement('div')
    const nm = document.createElement('div')
    nm.style.fontWeight = '600'
    nm.textContent = rt.routeName
    const meta = document.createElement('small')
    meta.textContent =
      rt.startName && rt.endName
        ? short(rt.startName, 12) + ' ↔ ' + short(rt.endName, 12)
        : '노선 ID ' + rt.routeId
    info.append(nm, meta)

    const chevron = document.createElement('span')
    chevron.textContent = expandedRouteKey === key ? '▾' : '▸'
    head.append(badge, info, chevron)
    row.append(head)

    if (expandedRouteKey === key) {
      const sub = document.createElement('div')
      sub.className = 'sub-panel'
      if (loadingStops) {
        sub.textContent = '정류장 목록 불러오는 중…'
      } else {
        const hint = document.createElement('small')
        hint.textContent =
          '노선도에 강조(★)할 기준 정류장을 선택하세요 (선택 안 해도 추가 가능)'
        sub.append(hint)
        const checks = document.createElement('div')
        checks.className = 'stop-checks'
        expandedRouteStops.forEach((s) => {
          const lbl = document.createElement('label')
          const cb = document.createElement('input')
          cb.type = 'checkbox'
          cb.checked = selectedFocusSeqs.has(s.seq)
          cb.onchange = () => {
            if (cb.checked) selectedFocusSeqs.add(s.seq)
            else selectedFocusSeqs.delete(s.seq)
          }
          lbl.append(
            cb,
            s.seq + '. ' + s.name + (s.arsId ? ' (' + s.arsId + ')' : ''),
          )
          checks.append(lbl)
        })
        sub.append(checks)

        const saveBtn = btn(
          trackingFavorites(cfg).some((t) => t.id === key)
            ? '실시간 위치 업데이트'
            : '+ 실시간 위치에 추가',
          () => {
            const focusStops = expandedRouteStops
              .filter((s) => selectedFocusSeqs.has(s.seq))
              .map(({ seq, name, arsId, stationId }) => ({
                seq,
                name,
                arsId,
                stationId,
              }))
            const fav: TrackFav = {
              id: key,
              provider,
              routeId,
              routeName: rt.routeName,
              startName: rt.startName,
              endName: rt.endName,
              turnSeq: expandedRouteTurn,
              focusStops,
            }
            cfg.hiddenTracks = cfg.hiddenTracks.filter(
              (id) => trackingEntry('track:' + id) !== 'track:' + key,
            )
            const idx = cfg.tracks.findIndex(
              (t) => trackKey(t.provider, t.routeId) === key,
            )
            if (idx >= 0) cfg.tracks[idx] = fav
            else cfg.tracks.push(fav)
            commitChange(entryId('track', key))
          },
          'primary-btn',
        )
        sub.append(saveBtn)
      }
      row.append(sub)
    }

    resWrap.append(row)
  })
  box.append(resWrap)
}

function renderGoogleAdder(box: HTMLElement) {
  const form = document.createElement('form')
  form.className = 'search-bar'
  const input = document.createElement('input')
  input.value = googleQuery
  input.type = 'search'
  input.maxLength = 180
  input.placeholder = '목적지 이름 또는 주소'
  input.setAttribute('aria-label', '목적지 이름 또는 주소')
  input.oninput = () => {
    googleQuery = input.value
  }
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.className = 'primary-btn'
  submit.textContent = googleSearching ? '검색 중…' : '경로 검색'
  submit.disabled = googleSearching
  form.append(input, submit)
  form.onsubmit = async (event) => {
    event.preventDefault()
    const destination = input.value.trim()
    if (!destination || googleSearching) return
    googleSearching = true
    googleDraft = undefined
    googleStatus = ''
    renderAdder()
    try {
      const { trips, warning } = await requestGoogleRoutes(destination)
      googleDraft = { destination, results: trips || [] }
      googleStatus = warning || ''
    } catch (error) {
      googleStatus =
        error instanceof Error ? error.message : 'Google 경로 검색 실패'
    } finally {
      googleSearching = false
      if (mode === 'trip') renderAdder()
    }
  }
  box.append(form)
  if (googleStatus) {
    const status = document.createElement('p')
    status.setAttribute('role', 'status')
    status.textContent = googleStatus
    box.append(status)
  }
  const draft = googleDraft
  if (!draft?.results.length) return
  const source = document.createElement('small')
  source.textContent = draft.destination + ' · Google Maps'
  box.append(source)
  for (const [index, trip] of draft.results.entries()) {
    const googleRank = trip.googleRank ?? index
    const exists = cfg.trips.some(
      (item) =>
        item.googleRank === googleRank && item.to.name === draft.destination,
    )
    const row = document.createElement('div')
    row.className = 'sub-item'
    const description = document.createElement('div')
    description.textContent =
      '경로 ' +
      (googleRank + 1) +
      ' · 약 ' +
      trip.minutes +
      '분 · 환승 ' +
      trip.transfers +
      '회'
    const legList = document.createElement('small')
    legList.textContent = trip.legs
      .map((leg) => leg.label + ' ' + short(leg.stops.at(-1)?.name || '', 14))
      .join(' → ')
    description.append(legList)
    const saveButton = btn(
      exists ? '✓ 추가됨' : '+ 즐겨찾기',
      () => {
        if (
          cfg.trips.some(
            (item) =>
              item.googleRank === googleRank &&
              item.to.name === draft.destination,
          )
        )
          return
        const item: TripFav = {
          id: crypto.randomUUID(),
          from: { name: '현재 위치' },
          to: { name: draft.destination },
          googleRank,
        }
        cfg.trips.push(item)
        commitChange(entryId('trip', item.id))
      },
      'primary-btn',
    )
    saveButton.disabled = exists
    row.append(description, saveButton)
    box.append(row)
  }
}

function renderTripAdder(box: HTMLElement) {
  const makeSlot = (
    slot: 'from' | 'to',
    labelText: string,
    query: string,
    setQuery: (v: string) => void,
    results: StationSearchResult[],
    setResults: (v: StationSearchResult[]) => void,
    picked: TripEndpoint | null,
    setPicked: (v: TripEndpoint | null) => void,
  ) => {
    const wrap = document.createElement('div')
    wrap.style.marginBottom = '12px'
    const bar = document.createElement('form')
    bar.className = 'search-bar'
    const inp = document.createElement('input')
    inp.type = 'search'
    inp.placeholder = labelText + ' 정류장명 또는 번호 검색'
    inp.value = query
    inp.oninput = () => setQuery(inp.value)
    const submit = document.createElement('button')
    submit.type = 'submit'
    submit.textContent =
      tripSearching === slot ? '검색 중…' : labelText + ' 검색'
    submit.disabled = tripSearching === slot
    bar.onsubmit = async (e) => {
      e.preventDefault()
      const q = inp.value.trim()
      if (!q) return
      setQuery(q)
      tripSearching = slot
      renderAdder()
      try {
        setResults(
          await apiGet<StationSearchResult[]>('/api/search/stations', { q }),
        )
      } catch {
        setResults([])
        message('정류장 검색 실패')
      } finally {
        tripSearching = ''
        renderAdder()
      }
    }
    bar.append(inp, submit)
    wrap.append(bar)

    if (picked) {
      const pk = document.createElement('div')
      pk.className = 'trip-picked'
      const name = document.createElement('span')
      name.textContent =
        labelText +
        ' ' +
        picked.name +
        (picked.arsId ? ' (' + picked.arsId + ')' : '')
      pk.append(name)
      pk.append(
        btn(
          '변경',
          () => {
            setPicked(null)
            renderAdder()
          },
          'ghost-btn',
        ),
      )
      wrap.append(pk)
    } else if (results.length) {
      const rl = document.createElement('div')
      rl.className = 'search-results'
      results.slice(0, 8).forEach((st) => {
        const row = document.createElement('div')
        row.className = 'search-row'
        const head = document.createElement('div')
        head.className = 'search-row-head'
        head.onclick = () => {
          setPicked({
            name: st.name,
            provider: st.provider,
            stationId: st.stationId,
            arsId: st.arsId,
            lat: st.lat,
            lon: st.lon,
          })
          setResults([])
          renderAdder()
        }
        const badge = document.createElement('span')
        badge.className = 'badge ' + st.provider
        badge.textContent = st.provider === 'seoul' ? '서울' : '경기'
        const info = document.createElement('div')
        const name = document.createElement('strong')
        name.textContent = st.name
        const number = document.createElement('small')
        number.textContent = st.arsId ? '번호 ' + st.arsId : st.stationId
        info.append(name, number)
        head.append(badge, info)
        row.append(head)
        rl.append(row)
      })
      wrap.append(rl)
    }
    box.append(wrap)
  }

  makeSlot(
    'from',
    '출발',
    tripFromQuery,
    (v) => (tripFromQuery = v),
    tripFromResults,
    (v) => (tripFromResults = v),
    tripFromPicked,
    (v) => {
      tripFromPicked = v
      clearTripResults()
    },
  )
  makeSlot(
    'to',
    '도착',
    tripToQuery,
    (v) => (tripToQuery = v),
    tripToResults,
    (v) => (tripToResults = v),
    tripToPicked,
    (v) => {
      tripToPicked = v
      clearTripResults()
    },
  )

  const search = btn(
    tripSearchLoading ? '경로 검색 중…' : '경로 검색',
    async () => {
      if (!tripFromPicked || !tripToPicked) return
      clearTripResults()
      const version = tripSearchVersion
      tripSearchLoading = true
      const draft: TripFav = {
        id: 'search',
        from: tripFromPicked,
        to: tripToPicked,
      }
      renderAdder()
      try {
        const result = await apiGet<Result>('/api/status', {
          selection: JSON.stringify({ widget: 'trip:search', trips: [draft] }),
        })
        if (version !== tripSearchVersion) return
        tripResults = result.trips || []
        tripSearchMessage =
          result.warning || (tripResults.length ? '' : '검색 결과 없음')
      } catch {
        if (version === tripSearchVersion)
          tripSearchMessage = '경로 검색 실패 · 연결을 확인하세요'
      } finally {
        if (version === tripSearchVersion) {
          tripSearchLoading = false
          renderAdder()
        }
      }
    },
    'primary-btn',
  )
  search.disabled = !tripFromPicked || !tripToPicked || tripSearchLoading
  box.append(search)
  if (tripSearchMessage) {
    const status = document.createElement('p')
    status.textContent = tripSearchMessage
    box.append(status)
  }
  if (!tripFromPicked || !tripToPicked) return
  const from = tripFromPicked
  const to = tripToPicked
  const stationKey = (s: TripEndpoint) =>
    [s.provider, s.stationId || s.arsId || s.name].join(':')
  const candidates = document.createElement('div')
  candidates.className = 'sub-list'
  for (const trip of tripResults) {
    const routeName = trip.legs[0]?.label
    if (!routeName) continue
    const tid = [
      stationKey(from),
      stationKey(to),
      trip.routeId || routeName,
    ].join('>')
    const row = document.createElement('div')
    row.className = 'sub-item'
    const description = document.createElement('span')
    description.textContent =
      trip.legs.map((leg) => leg.label).join(' → ') +
      ' · 약 ' +
      trip.minutes +
      '분 · 환승 ' +
      trip.transfers +
      '회'
    const added = cfg.trips.some((saved) => saved.id === tid)
    const add = btn(
      added ? '✓ 추가됨' : '+ 즐겨찾기',
      () => {
        if (cfg.trips.some((saved) => saved.id === tid)) return
        cfg.trips.push({ id: tid, from, to, routeId: trip.routeId, routeName })
        commitChange(entryId('trip', tid))
      },
      'primary-btn',
    )
    add.disabled = added
    row.append(description, add)
    candidates.append(row)
  }
  box.append(candidates)
}

function renderCustomAdder(box: HTMLElement) {
  el('adderTitle').textContent = '기존 즐겨찾기에서 바로보기 추가'
  const inp = document.createElement('input')
  inp.type = 'search'
  inp.placeholder = '즐겨찾기 검색'
  inp.value = customFilter
  inp.oninput = () => {
    customFilter = inp.value
    renderAdder()
  }
  box.append(inp)

  const candidates = entries(cfg).filter(
    (v) =>
      !cfg.custom.includes(v) &&
      (!customFilter.trim() ||
        labelOf(v).toLowerCase().includes(customFilter.trim().toLowerCase())),
  )

  if (!candidates.length) {
    const p = document.createElement('div')
    p.className = 'empty-msg'
    p.textContent =
      entries(cfg).length === 0
        ? '먼저 도착정보, 실시간 위치, 길안내 탭에서 즐겨찾기를 추가하세요.'
        : '추가할 수 있는 즐겨찾기 항목이 없습니다.'
    box.append(p)
    return
  }

  const wrap = document.createElement('div')
  wrap.className = 'sub-list'
  wrap.style.marginTop = '10px'
  candidates.forEach((v) => {
    const row = document.createElement('div')
    row.className = 'sub-item'
    const sp = document.createElement('span')
    sp.textContent = labelOf(v)
    row.append(
      sp,
      btn(
        '+ 추가',
        () => {
          cfg.custom.push(v)
          commitChange(v)
        },
        'primary-btn',
      ),
    )
    wrap.append(row)
  })
  box.append(wrap)
}

function renderAdder() {
  const card = document.createElement('div')
  card.className = 'adder-card'
  if (mode === 'arrive') renderArriveAdder(card)
  else if (mode === 'track') renderTrackAdder(card)
  else if (mode === 'trip') {
    el('adderTitle').textContent = '현재 위치에서 대중교통 길찾기'
    renderGoogleAdder(card)
    const legacy = document.createElement('details')
    legacy.open = el('adder').querySelector('details')?.open ?? false
    const heading = document.createElement('summary')
    heading.textContent = '정류장 간 직통 버스 검색'
    legacy.append(heading)
    renderTripAdder(legacy)
    card.append(legacy)
  } else renderCustomAdder(card)
  el('adder').replaceChildren(card)
}

function phone() {
  el('modes').replaceChildren(
    ...modesList.map((m) =>
      btn(modes[m], () => goMode(m), m === mode ? 'active' : ''),
    ),
  )
  renderFavorites()
  renderAdder()
}

let widgetRequest = 0

async function refreshWidgetPreview() {
  const request = ++widgetRequest
  if (!(el('widgetPanel') as HTMLDetailsElement).open) return

  const renderCards = (
    cards: Pick<WidgetResponse, 'summary' | 'detail'> & Partial<WidgetResponse>,
  ) => {
    if (request !== widgetRequest) return
    drawWidgetPreview(el('card'), 'card', cards.card, cards.summary)
    drawWidgetPreview(el('expanded'), 'expanded', cards.expanded, cards.detail)
  }
  if (!cfg.widget) {
    renderCards(widget(cfg, [], '대시보드'))
    return
  }
  try {
    renderCards(
      await apiGet<WidgetResponse>('/api/widget', {
        selection: selectionPayload(cfg.widget),
      }),
    )
  } catch {
    renderCards({
      summary: '위젯 데이터를 불러오지 못했습니다.',
      detail: '교통정보 서버 연결을 확인하세요.',
    })
  }
}

function renderWidgetPanel() {
  const all = entries(cfg).map((v) => [v, labelOf(v)])
  const pairs = cfg.custom.length
    ? [...all, ['custom', labelOf('custom')]]
    : all
  const sel = el('widget') as HTMLSelectElement
  sel.replaceChildren(
    ...(pairs.length
      ? pairs.map(([v, t]) => new Option(t, v))
      : [new Option('즐겨찾기를 먼저 추가하세요', '')]),
  )
  sel.value = cfg.widget
  if (!bridge)
    el('widgetStatus').textContent =
      '안경 위젯 설정 저장은 Even 앱에서 할 수 있습니다.'
  void refreshWidgetPreview()
}

const fontSpecs: {
  key: keyof FontSizes
  label: string
  pixels: [number, number, number, number]
}[] = [
  {
    key: 'header',
    label: '공통 · 상단 헤더',
    pixels: [14, 17, defaultFonts.header, 26],
  },
  { key: 'menuItem', label: '공통 · 안경 메뉴 목록', pixels: [16, 19, 22, 28] },
  {
    key: 'arriveMain',
    label: '도착정보 · 상단 메인',
    pixels: [20, 23, 27, 34],
  },
  { key: 'arriveSub', label: '도착정보 · 하단 목록', pixels: [15, 17, 20, 26] },
  {
    key: 'trackLabel',
    label: '실시간 위치 · 노선/정류장명',
    pixels: [13, 15, 17, 24],
  },
  {
    key: 'trackList',
    label: '실시간 위치 · 하단 차량 목록',
    pixels: [14, 16, 19, 26],
  },
  { key: 'tripMain', label: '길안내 · 경로/목적지', pixels: [17, 19, 22, 30] },
  {
    key: 'tripSub',
    label: '길안내 · 구간/세부 정보',
    pixels: [13, 15, 17, 24],
  },
]

const sizeLabels = ['아주 작게', '작게', '보통', '크게']

function renderSettingsPanel() {
  const wrap = el('fontControls')
  wrap.replaceChildren(
    ...fontSpecs.map((spec) => {
      const box = document.createElement('div')
      box.className = 'font-control'
      const label = document.createElement('label')
      const select = document.createElement('select')
      select.id = 'font-' + spec.key
      label.htmlFor = select.id
      label.textContent = spec.label
      select.append(
        ...spec.pixels.map((px, i) => new Option(sizeLabels[i], String(px))),
      )
      const current = cfg.fonts[spec.key]
      const closest = spec.pixels.reduce(
        (best, px) =>
          Math.abs(px - current) < Math.abs(best - current) ? px : best,
        spec.pixels[2],
      )
      cfg.fonts[spec.key] = closest
      select.value = String(closest)
      select.onchange = () => {
        cfg.fonts[spec.key] = Number(select.value)
        render()
        save()
      }
      box.append(label, select)
      return box
    }),
  )

  inputEl('start').checked = cfg.start
  inputEl('alert').checked = cfg.alert
  el('endpoint').textContent = hasServer
    ? '연결 서버: ' +
      (api || '로컬 개발 서버 (127.0.0.1:8787)') +
      ' · 서울/경기 실시간 (API 키 불필요)'
    : 'API 서버 주소(VITE_TRANSIT_URL)가 설정되지 않았습니다. Cloudflare Workers 등에 배포 후 주소를 연결하세요.'
}

function statusText(s: string) {
  el('status').textContent = s
}

el('openWidget').onclick = () => {
  ;(el('widgetPanel') as HTMLDetailsElement).open = true
  el('widgetPanel').scrollIntoView({ behavior: 'smooth' })
}
el('widgetPanel').ontoggle = () => void refreshWidgetPreview()
el('openSettings').onclick = () => {
  ;(el('settings') as HTMLDetailsElement).open = true
  el('settings').scrollIntoView({ behavior: 'smooth' })
}
el('resetFonts').onclick = () => {
  cfg.fonts = { ...defaultFonts }
  renderSettingsPanel()
  render()
  save()
}
el('widget').onchange = () => {
  cfg.widget = (el('widget') as HTMLSelectElement).value
  renderWidgetPanel()
  save()
}
for (const k of ['start', 'alert'] as const) {
  inputEl(k).onchange = () => {
    cfg[k] = inputEl(k).checked
    save()
  }
}

try {
  restore(localStorage.getItem('preferences_v2') || '{}')
} catch {
  message('저장소 확인 필요')
}

openInitial()

void connect(
  act,
  statusText,
  (v) => {
    restore(v || '{}')
    openInitial()
    save()
  },
  (v) => {
    active = v
    if (!v) stopGuide()
    else void refresh()
  },
).catch(() => statusText('G2 미리보기'))

setInterval(() => {
  if (active) render(true)
}, 1000)

setInterval(() => {
  if (active && id && !id.startsWith('trip:')) void refresh()
}, 5000)

setInterval(() => void refreshWidgetPreview(), 60000)

window.addEventListener('pagehide', stopGuide)
