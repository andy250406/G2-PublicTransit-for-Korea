import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { loadEnv } from 'vite'
const endpoint = loadEnv('production', process.cwd()).VITE_TRANSIT_URL
const app = JSON.parse(readFileSync('app.json', 'utf8'))
if (endpoint) {
  const u = new URL(endpoint)
  if (u.protocol !== 'https:' || endpoint !== u.origin)
    throw Error(
      'VITE_TRANSIT_URL must be an HTTPS origin without trailing slash',
    )
  app.permissions.push({
    name: 'network',
    desc: '대중교통 도착정보와 이동 경로를 조회합니다.',
    whitelist: [u.hostname],
  })
}
writeFileSync('.app-build.json', JSON.stringify(app))
execFileSync(
  process.platform === 'win32' ? 'evenhub.cmd' : 'evenhub',
  [
    'pack',
    '.app-build.json',
    'dist',
    '--sdk-ver',
    '0.0.16',
    '-o',
    endpoint ? 'transit-kr.ehpk' : 'transit-demo.ehpk',
  ],
  { stdio: 'inherit', shell: process.platform === 'win32' },
)
