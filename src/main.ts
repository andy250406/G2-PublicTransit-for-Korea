import './style.css'
import {
  entries,
  modes,
  lines,
  defaults,
  demo,
  title,
  short,
  locate,
  anchors,
  windowFor,
  line,
} from './transit.ts'
import type { Mode, Settings, Line, Result } from './transit.ts'
import { widget } from './widget.ts'
import { draw, heading } from './hud.ts'
import type { Screen } from './hud.ts'
import { connect, location, bridge, display } from './glasses.ts'
import type { Action } from './glasses.ts'
const el = (id: string) => document.getElementById(id)!
const input = (id: string) => el(id) as HTMLInputElement
const canvas = document.querySelector('canvas')!
const api = import.meta.env.VITE_TRANSIT_URL || ''
const hasServer = !!api || import.meta.env.DEV
let cfg: Settings = {
  ...structuredClone(defaults),
  ...JSON.parse(import.meta.env.VITE_LOCAL_PRESET || '{}'),
}
const initial = structuredClone(lines)
let mode: Mode = 'track',
  view: 'root' | 'list' | 'detail' = 'detail',
  id = 'track:dj',
  choice = 0,
  page = 0
let data: Result = {},
  guide: Screen['guide'],
  updated = 0,
  loading = false,
  active = true,
  stopGps: (() => void) | undefined
let generation = 0,
  alertKey = '',
  msg = '',
  gpsMsg = '',
  lastGPS = 0
function clock() {
  return new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul' })
}
function btn(label: string, click: () => void, cls = '') {
  const b = document.createElement('button')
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
const label = (v: string) =>
  v === 'custom'
    ? '사용자 지정 바로보기'
    : modes[v.split(':')[0] as Mode] + ' · ' + title(v)
function selection(target: string) {
  const items = target === 'custom' ? cfg.custom.slice(0, 4) : [target]
  const pins = cfg.pins.filter((p) =>
    items.some(
      (v) =>
        v === 'track:' + p.split(':')[0] ||
        v ===
          'arrive:' +
            lines
              .find((l) => l.id === p.split(':')[0])
              ?.stops.find((s) => s.seq === Number(p.split(':')[1]))?.name,
    ),
  )
  return JSON.stringify({
    widget: target,
    pins,
    routes: items.filter((t) => t.startsWith('trip:')).map((t) => t.slice(5)),
    custom: items,
    live: cfg.live,
  })
}
let storage = Promise.resolve()
function save() {
  const json = JSON.stringify(cfg),
    sel = selection(cfg.widget)
  try {
    localStorage.setItem('preferences', json)
  } catch {
    message('브라우저 저장 실패')
  }
  if (bridge)
    storage = storage
      .then(async () => {
        if (
          !(await bridge!.setLocalStorage('preferences', json)) ||
          !(await bridge!.setLocalStorage('transitSelection', sel))
        )
          throw Error()
        message('안경 설정 저장됨')
      })
      .catch(() => message('Even 앱 설정 저장 실패'))
}
async function restore(v: string) {
  try {
    if (v === '{}') return
    const saved = JSON.parse(v)
    if (!['pins', 'routes', 'custom'].every((k) => Array.isArray(saved[k])))
      return
    cfg = { ...structuredClone(defaults), ...saved }
    if (!hasServer) cfg.live = false
    if (cfg.live) await updateCatalog()
  } catch {
    message('저장된 설정을 읽지 못했습니다')
  }
}
function clean() {
  const all = entries(cfg)
  cfg.custom = cfg.custom.filter((e) => all.includes(e))
  if (
    !all.includes(cfg.widget) &&
    !(cfg.widget === 'custom' && cfg.custom.length)
  )
    cfg.widget = all[0] || 'custom'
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
  settings()
  if (cfg.start && cfg.custom.length) change('custom', cfg.custom[0])
  else if (list().length) change(mode, list()[0])
  else change('arrive', undefined, true)
}
function goMode(m: Mode) {
  change(m, m === 'custom' ? cfg.custom[0] : undefined)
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
async function refresh() {
  if (view !== 'detail' || loading || guide || !active) return
  const current = generation
  loading = true
  try {
    let next: Result
    if (cfg.live) {
      const res = await fetch(
        api +
          '/api/status?' +
          new URLSearchParams({ selection: selection(id) }),
        { signal: AbortSignal.timeout(12500), cache: 'no-store' },
      )
      if (!res.ok) throw Error()
      next = await res.json()
    } else next = demo(id, cfg, Math.floor(Date.now() / 15000))
    if (current !== generation || guide) return
    data = next
    msg = next.warning || ''
    if (next.rows || next.cars || next.trips) updated = Date.now()
    page = page % pageCount()
    if (data.trips && choice >= data.trips.length) choice = 0
    showAlert()
  } catch {
    if (current === generation) {
      data = { warning: '서버 연결 실패' }
      msg = '연결을 확인하세요'
    }
  } finally {
    if (current === generation) {
      loading = false
      render()
      phone()
    }
  }
}
function render() {
  const menu =
    view === 'root'
      ? modesList.map((m) => modes[m])
      : view === 'list'
        ? list().map(title)
        : undefined
  if (menu && !menu.length) menu.push('휴대폰에서 항목을 추가하세요')
  const custom = mode === 'custom' && view === 'detail'
  let hint =
    view === 'detail' ? '탭 새로고침  ·  길게 뒤로' : '스크롤 이동  ·  탭 선택'
  if (custom)
    hint =
      cfg.custom.indexOf(id) +
      1 +
      ' / ' +
      cfg.custom.length +
      '    스크롤 넘기기  ·  탭 열기'
  else if (data.trips?.length) hint = '스크롤 경로 선택  ·  탭 안내 시작'
  else if (view === 'detail' && pageCount() > 1)
    hint = page + 1 + ' / ' + pageCount() + '    스크롤 더 보기  ·  탭 새로고침'
  if (guide) {
    const stops = guide.trip.legs[guide.index].stops
    if (lastGPS && Date.now() - lastGPS > 12000) guide.gps = false
    hint =
      (gpsMsg ? gpsMsg + '  ·  ' : '') +
      (guide.seq >= stops.at(-1)!.seq
        ? guide.index === guide.trip.legs.length - 1
          ? '탭 안내 종료'
          : '탭 다음 구간'
        : '탭 다음 정류장  ·  길게 종료')
  }
  const heads = draw(canvas, {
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
            : heading(id),
    clock: clock(),
    age: updated ? Math.floor((Date.now() - updated) / 1000) : -1,
    choice,
    page,
    hint: msg || hint,
  })
  el('notice').textContent =
    (cfg.live ? '실시간 모드' : '예시 데이터') + '  ·  ' + (msg || hint)
  el('pick').textContent = guide
    ? '다음'
    : view !== 'detail' || custom
      ? '선택'
      : data.trips?.length
        ? '안내 시작'
        : '새로고침'
  void display(canvas, heads, statusText).catch(() => statusText('전송 오류'))
}
function startLeg(index: number) {
  if (!guide) return
  const current = guide.trip.legs[index]
  guide.index = index
  guide.seq = current.stops[0].seq
  guide.gps = false
  if (cfg.live && current.label !== '도보' && !current.stops.some((p) => p.lat))
    gpsMsg = '좌표 없음'
  else gpsMsg = ''
}
function startTrip() {
  const trip = data.trips?.[choice]
  if (!trip) return
  msg = ''
  guide = { trip, index: 0, seq: 0, gps: false }
  startLeg(0)
  const session = guide
  let alerted = false
  if (cfg.live && bridge)
    void location((lat, lon) => {
      if (guide !== session) return
      const stops = trip.legs[guide.index].stops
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
function pageCount() {
  if (data.rows) return Math.max(1, Math.ceil((data.rows.length - 1) / 3))
  if (data.cars) {
    const stops = windowFor(line(id.split(':')[1]), cfg.pins)
    return Math.max(
      1,
      Math.ceil(
        data.cars.filter(
          (c) => c.seq >= stops[0].seq && c.seq <= stops.at(-1)!.seq,
        ).length / 2,
      ),
    )
  }
  return 1
}
function act(key: Action) {
  const d = key === 'up' ? -1 : 1,
    wrap = (index: number, n: number) => (index + d + n) % Math.max(n, 1)
  if (key === 'back') {
    if (guide) {
      stopGuide()
      void refresh()
    } else if (view === 'detail' && mode !== 'custom') return change(mode)
    else return change(mode, undefined, true)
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
      if (view === 'root') return goMode(modesList[choice])
      if (list()[choice]) return change(mode, list()[choice])
    } else choice = wrap(choice, view === 'root' ? 4 : list().length)
  } else if (mode === 'custom') {
    if (key === 'pick') return change(id.split(':')[0] as Mode, id)
    return change('custom', list()[wrap(list().indexOf(id), list().length)])
  } else if (data.trips?.length) {
    if (key === 'pick') startTrip()
    else choice = wrap(choice, data.trips.length)
  } else if (key === 'pick') void refresh()
  else page = wrap(page, pageCount())
  phone()
  render()
}
function phone() {
  el('modes').replaceChildren(
    ...modesList.map((m) =>
      btn(modes[m], () => goMode(m), m === mode ? 'active' : ''),
    ),
  )
  const items = list().map((v, i) => {
    const b = btn(
      '',
      () => change(mode, v),
      'item' + (v === id || (view === 'list' && choice === i) ? ' active' : ''),
    )
    const name = document.createElement('span')
    name.textContent = title(v)
    const sub = document.createElement('small')
    if (mode === 'track')
      sub.textContent = anchors(
        lines.find((l) => l.id === v.split(':')[1])!,
        cfg.pins,
      )
        .map((s) => short(s.name))
        .join(' · ')
    else if (mode === 'custom') sub.textContent = modes[v.split(':')[0] as Mode]
    else if (mode === 'arrive')
      sub.textContent = lines
        .filter((l) => anchors(l, cfg.pins).some((s) => s.name === v.slice(7)))
        .map((l) => l.name)
        .join(' · ')
    name.append(sub)
    const arrow = document.createElement('i')
    arrow.textContent = v === id ? '●' : '›'
    b.append(name, arrow)
    return b
  })
  el('list').replaceChildren(...items)
  if (guide) {
    const item = guide.trip.legs[guide.index]
    const summary = document.createElement('p')
    summary.textContent =
      item.label +
      ' · ' +
      item.stops[0].name +
      ' → ' +
      item.stops.at(-1)!.name +
      ' · 예상 ' +
      item.minutes +
      '분'
    el('list').prepend(summary)
    el('list').prepend(
      btn(
        '여기서 내렸어요 · 다음 구간',
        () => {
          guide!.seq = item.stops.at(-1)!.seq
          act('pick')
        },
        'item active',
      ),
    )
  } else if (data.trips?.length && mode === 'trip') {
    const options = data.trips.map((t, i) =>
      btn(
        t.minutes +
          '분 · ' +
          t.legs
            .map(
              (l) =>
                l.label +
                (l.label === '도보' ? '' : ' (' + l.stops.at(-1)!.name + ')'),
            )
            .join(' → '),
        () => {
          choice = i
          render()
          phone()
        },
        'item' + (choice === i ? ' active' : ''),
      ),
    )
    el('list').prepend(
      ...options,
      btn('경로 다시 조회', () => void refresh(), 'item'),
    )
  }
  if (!items.length)
    el('list').append(btn('설정에서 항목 추가', openSettings, 'item'))
}
function options(key: string, pairs: string[][]) {
  const e = el(key) as HTMLSelectElement,
    old = e.value
  e.replaceChildren(...pairs.map(([v, t]) => new Option(t, v)))
  if (pairs.some(([v]) => v === old)) e.value = old
}
function renderPins() {
  const filter = input('filter').value.trim()
  const labels = lines.flatMap((l) =>
    l.stops
      .filter((s) => (s.name + l.name + l.dir).includes(filter))
      .map((s) => {
        const p = l.id + ':' + s.seq,
          b = document.createElement('input'),
          box = document.createElement('label')
        b.type = 'checkbox'
        b.checked = cfg.pins.includes(p)
        b.onchange = () => {
          cfg.pins = b.checked
            ? [...cfg.pins, p]
            : cfg.pins.filter((t) => t !== p)
          edit()
        }
        box.append(b, s.name + ' · ' + l.name + ' ' + l.dir + ' 방면')
        return box
      }),
  )
  el('pins').replaceChildren(...labels)
}
function edit() {
  clean()
  save()
  settings()
  if (id && list().includes(id)) change(mode, id)
  else goMode(mode)
}
function reorder(key: 'custom' | 'routes') {
  const items = cfg[key]
  el(key).replaceChildren(
    ...items.map((v, i) => {
      const row = document.createElement('div'),
        name = document.createElement('span')
      row.className = 'item'
      name.textContent = key === 'custom' ? label(v) : v.replace('>', ' → ')
      row.append(name)
      if (i > 0)
        row.append(
          btn('↑', () => {
            items.splice(i, 1)
            items.splice(i - 1, 0, v)
            edit()
          }),
        )
      if (i < items.length - 1)
        row.append(
          btn('↓', () => {
            items.splice(i, 1)
            items.splice(i + 1, 0, v)
            edit()
          }),
        )
      row.append(
        btn('삭제', () => {
          items.splice(i, 1)
          edit()
        }),
      )
      return row
    }),
  )
}
function settings() {
  renderPins()
  reorder('routes')
  reorder('custom')
  const names = [
    ...new Set(lines.flatMap((l) => l.stops.map((s) => s.name))),
  ].map((n) => [n, n])
  options('from', names)
  options('to', names)
  const all = entries(cfg).map((v) => [v, label(v)])
  options(
    'target',
    all.filter(([v]) => !cfg.custom.includes(v)),
  )
  options(
    'widget',
    cfg.custom.length ? [...all, ['custom', label('custom')]] : all,
  )
  input('widget').value = cfg.widget
  for (const k of ['start', 'live', 'alert'] as const) input(k).checked = cfg[k]
  input('live').disabled = !hasServer
  el('endpoint').textContent = hasServer
    ? api || '로컬 서버 · 8787'
    : '예시 전용 빌드입니다. 실시간 연결은 서버 주소를 설정하고 다시 빌드하세요.'
  const samples =
    cfg.widget === 'custom' ? cfg.custom.slice(0, 4) : [cfg.widget]
  const w = widget(
    cfg,
    samples.map((v) => demo(v, cfg)),
    '예시 · ' + clock(),
  )
  el('card').textContent = w.summary
  el('expanded').textContent = w.detail
}
async function updateCatalog() {
  if (!cfg.live) {
    lines.splice(0, lines.length, ...structuredClone(initial))
    return
  }
  try {
    const r = await fetch(api + '/api/lines', {
      signal: AbortSignal.timeout(9000),
    })
    const next: Line[] = await r.json()
    if (cfg.live && next.length === lines.length)
      lines.splice(0, lines.length, ...next)
  } catch {
    message('정류장 갱신 실패 · 내장 목록 사용')
  }
}
function openSettings() {
  ;(el('settings') as HTMLDetailsElement).open = true
  el('settings').scrollIntoView({ behavior: 'smooth' })
}
function statusText(s: string) {
  el('status').textContent = s
}
el('prefs').onclick = openSettings
input('filter').oninput = renderPins
el('routeAdd').onclick = () => {
  const a = input('from').value,
    b = input('to').value,
    key = a + '>' + b
  if (a === b || cfg.routes.includes(key)) {
    message('다른 출발지와 도착지를 선택하세요')
    return
  }
  cfg.routes.push(key)
  edit()
}
el('add').onclick = () => {
  const v = input('target').value
  if (v) {
    cfg.custom.push(v)
    edit()
  }
}
input('widget').onchange = () => {
  cfg.widget = input('widget').value
  settings()
  save()
}
for (const k of ['start', 'alert'] as const)
  input(k).onchange = () => {
    cfg[k] = input(k).checked
    save()
  }
input('live').onchange = async () => {
  cfg.live = input('live').checked
  change(mode)
  await updateCatalog()
  edit()
}
document
  .querySelectorAll<HTMLButtonElement>('[data-key]')
  .forEach((b) => (b.onclick = () => act(b.dataset.key as Action)))
let sx = 0
canvas.onpointerdown = (e) => {
  sx = e.clientX
}
canvas.onpointerup = (e) => {
  const delta = e.clientX - sx
  act(Math.abs(delta) < 34 ? 'pick' : delta > 0 ? 'up' : 'down')
}
try {
  await restore(localStorage.getItem('preferences') || '{}')
} catch {
  message('저장소 확인 필요')
}
openInitial()
void connect(
  act,
  statusText,
  (v) => {
    void restore(v || '{}').then(() => {
      openInitial()
      save()
    })
  },
  (v) => {
    active = v
    if (!v) stopGuide()
    else void refresh()
  },
).catch(() => statusText('G2 미리보기'))
setInterval(() => {
  if (active) render()
}, 1000)
setInterval(() => {
  if (active && !id.startsWith('trip:')) void refresh()
}, 5000)
window.addEventListener('pagehide', stopGuide)
