import { createServer } from 'node:http'
import { catalogue, live } from './providers.ts'
import { defaults, entries, pin, demo, lines } from '../src/transit.ts'
import { widget } from '../src/widget.ts'
const allowed = new Set(lines.flatMap((l) => l.stops.map((s) => s.name)))
const server = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json;charset=utf-8')
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Cache-Control', 'no-store')
  const send = (status: number, data: unknown) => {
    res.statusCode = status
    res.end(JSON.stringify(data))
  }
  try {
    const { pathname, searchParams: q } = new URL(
      req.url || '/',
      'http://localhost',
    )
    if (pathname === '/api/lines') {
      const all = await catalogue()
      for (const l of all) for (const s of l.stops) allowed.add(s.name)
      return send(200, all)
    }
    if (!['/api/widget', '/api/status'].includes(pathname)) return send(404, {})
    const input = JSON.parse(q.get('selection') || '{}')
    const cfg = { ...defaults, ...input }
    if (
      !Array.isArray(cfg.pins) ||
      !Array.isArray(cfg.routes) ||
      !Array.isArray(cfg.custom) ||
      cfg.pins.length > 80 ||
      cfg.routes.length > 50 ||
      cfg.pins.some((p: string) => !pin(p)) ||
      cfg.routes.some(
        (r: string) =>
          r.split('>').length !== 2 ||
          r.split('>').some((n) => !allowed.has(n)),
      )
    )
      return send(400, { error: '설정 확인 필요' })
    const ids: string[] =
      cfg.widget === 'custom' ? cfg.custom.slice(0, 4) : [cfg.widget]
    if (!ids.length || ids.some((id) => !entries(cfg).includes(id)))
      return send(400, { error: '대상 확인 필요' })
    const data = await Promise.all(
      ids.map(async (id) => {
        try {
          return cfg.live
            ? await live(id, cfg)
            : demo(id, cfg, Math.floor(Date.now() / 15000))
        } catch {
          return {
            warning: id.startsWith('trip:')
              ? '경로 조회 실패 · 키 및 정류장 확인'
              : '교통정보 조회 실패',
          }
        }
      }),
    )
    if (pathname === '/api/widget')
      return send(
        200,
        widget(
          cfg,
          data,
          (cfg.live ? '조회 ' : '예시 ') +
            new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul' }),
        ),
      )
    return send(200, data[0])
  } catch {
    return send(400, { error: '잘못된 요청' })
  }
})
server.listen(Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1')
