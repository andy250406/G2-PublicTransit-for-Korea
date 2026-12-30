import { defineConfig, loadEnv } from 'vite'
import { readFileSync } from 'node:fs'
export default defineConfig(({ mode }) => {
  const base = loadEnv(mode, process.cwd()).VITE_TRANSIT_URL
  const assets = ['manifest', 'layout', 'fixture'].map((name) => ({
    name: '/widget/' + name + '.json',
    data: readFileSync('widget/' + name + '.json', 'utf8').replaceAll(
      'https://example.invalid',
      base || 'https://example.invalid',
    ),
  }))
  return {
    base: './',
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      proxy: { '/api': 'http://127.0.0.1:8787' },
    },
    build: { target: 'esnext' },
    plugins: [
      {
        name: 'transit-widget',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const asset = assets.find((a) => a.name === req.url?.split('?')[0])
            if (!asset) return next()
            res.setHeader('Content-Type', 'application/json')
            res.end(asset.data)
          })
        },
        generateBundle() {
          if (base)
            for (const asset of assets)
              this.emitFile({
                type: 'asset',
                fileName: asset.name.slice(1),
                source: asset.data,
              })
        },
      },
    ],
  }
})
