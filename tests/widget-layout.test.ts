import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeSettings } from '../src/transit.ts'
import { widget } from '../src/widget.ts'

const layout = JSON.parse(
  readFileSync(new URL('../widget/layout.json', import.meta.url), 'utf8'),
)
const manifest = JSON.parse(
  readFileSync(new URL('../widget/manifest.json', import.meta.url), 'utf8'),
)
const now = new Date('2026-10-01T23:30:00Z')
const a = {
  id: 'gyeonggi:29409',
  provider: 'gyeonggi',
  stationId: '228000749',
  arsId: '29409',
  stationName: '역북초',
  routes: [{ routeId: '228000175', routeName: '5005', staOrder: 12 }],
}
const config = normalizeSettings({
  arrives: [a],
  tracks: [
    {
      provider: 'gyeonggi',
      routeId: '228000175',
      id: 'gyeonggi:228000175',
      routeName: '5005',
      focusStops: [{ seq: 55, name: '숭례문' }],
    },
  ],
  trips: [
    {
      id: 'favorite',
      googleRank: 1,
      from: { name: '현재 위치' },
      to: { name: '서울시청' },
    },
  ],
})
const arrive = 'arrive:gyeonggi:29409'
const track = 'track:gyeonggi:228000175'
const trip = 'trip:favorite'

test('both widget sizes provide differentiated card and expanded arrivals with local clock ETAs', () => {
  const render = widget(
    { ...config, widget: arrive },
    [
      {
        rows: [
          { line: '5005', no: '5566', kind: '', seq: 11, min: 8, away: 1 },
          { line: '5005', no: '1111', kind: '2층', seq: 10, min: 4, away: 2 },
        ],
      },
    ],
    '조회 08:30:00',
    now,
  )
  // Card: single soonest bus focus, no "가장 먼저 도착", no next bus
  assert.equal(render.card.context, '')
  assert.equal(render.card.time, '08:30')
  assert.equal(render.card.primary, '5005')
  assert.equal(render.card.value, '08:34')
  assert.match(render.card.rows, /2정거장 전/)
  assert.equal(render.card.times, '')
  assert.match(render.card.footer, /08:34/)
  assert.equal(render.card.graphics.length, 4)

  // Expanded: HUD-like hero + following arrivals, no footer clutter
  assert.equal(render.expanded.time, '08:30 기준')
  assert.match(render.expanded.primary, /5005 · 2정거장 전/)
  assert.equal(render.expanded.value, '08:34')
  assert.match(render.expanded.rows, /1정거장 전/)
  assert.equal(render.expanded.times, '08:38')
  assert.equal(render.expanded.footer, '')
  assert.equal(render.expanded.graphics.length, 4)
})

test('track card shows stop-based vehicle positions while expanded renders star route strip', () => {
  const render = widget(
    { ...config, widget: track },
    [
      {
        stops: [
          { seq: 12, name: '역북초' },
          { seq: 31, name: '수원IC', isPass: true },
          { seq: 32, name: '서울TG', isPass: true },
          { seq: 55, name: '숭례문' },
        ],
        cars: [{ seq: 31, no: '6236', kind: '저상' }],
      },
    ],
    '조회 08:30',
    now,
  )
  // Card: single leading star in context, vehicle list only, no footer
  assert.equal(render.card.context, '★ 역북초 | 숭례문 기준')
  assert.match(render.card.primary, /6236/)
  assert.equal(render.card.footer, '')

  // Expanded: no star prefix in labels, star markers in graphics, no footer legend
  assert.equal(render.expanded.primary, '역북초')
  assert.equal(render.expanded.value, '숭례문')
  assert.match(render.expanded.rows, /6236/)
  assert.equal(render.expanded.footer, '')

  for (const [variant, face] of [
    ['card', render.card],
    ['expanded', render.expanded],
  ]) {
    assert.equal(face.graphics.length, 4)
    face.graphics.forEach((bmp, index) => {
      const bytes = Buffer.from(bmp, 'base64')
      assert.equal(bytes.subarray(0, 2).toString(), 'BM')
      assert.equal(
        bytes.readInt32LE(18),
        layout[variant].imageObject[index].width,
      )
      assert.equal(
        bytes.readInt32LE(22),
        layout[variant].imageObject[index].height,
      )
      assert.ok(bytes.readInt32LE(18) <= 100)
    })
  }
  assert.notEqual(render.expanded.graphics[1], render.expanded.graphics[0])
  assert.ok(Buffer.byteLength(JSON.stringify(render)) < 256 * 1024)
})

test('both layout declarations bind every container and stay within widget bounds', () => {
  for (const variant of ['card', 'expanded']) {
    const view = layout[variant]
    const boxes = [...view.textObject, ...view.imageObject]
    assert.equal(view.containerTotalNum, boxes.length)
    assert.equal(view.textObject.length, 8)
    assert.equal(view.imageObject.length, 4)
    for (const box of boxes) {
      assert.ok(box.xPosition + box.width <= (variant === 'card' ? 352 : 576))
      assert.ok(box.yPosition + box.height <= 288)
      assert.equal(
        manifest.bindings[box.containerName].from,
        'data.' + box.containerName,
      )
      assert.ok(
        manifest.data.responseMap[box.containerName].startsWith(
          '$.' + variant + '.',
        ),
      )
    }
  }
})

test('the route favorite and custom list have useful summaries without a Google request', () => {
  const google = widget({ ...config, widget: trip }, [], '조회 08:30', now)
  assert.match(google.expanded.context, /서울시청/)
  assert.equal(google.expanded.value, '경로 2')
  assert.match(google.card.rows, /플러그인/)
  const custom = widget(
    { ...config, widget: 'custom', custom: [arrive, track, trip] },
    [],
    '조회 08:30',
    now,
  )
  assert.match(custom.card.context, /역북초/)
  assert.match(custom.card.rows, /5005/)
  assert.match(custom.expanded.rows, /서울시청/)
})
