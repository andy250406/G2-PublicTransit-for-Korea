import { createServer } from 'node:http'
import { handleApiRequest } from './handler.ts'

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  const response = await handleApiRequest(
    url,
    req.method,
    async () => {
      let payload = ''
      for await (const chunk of req) {
        payload += chunk.toString()
        if (payload.length > 4096) throw Error('요청 크기 초과')
      }
      return payload
    },
    { GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY },
  )
  res.statusCode = response.status
  response.headers.forEach((v, k) => res.setHeader(k, v))
  res.end(await response.text())
})

server.listen(Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1')
