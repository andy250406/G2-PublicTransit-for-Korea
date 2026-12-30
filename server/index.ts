import { createServer } from 'node:http'
import { handleApiRequest } from './handler.ts'

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  const response = await handleApiRequest(url)
  res.statusCode = response.status
  response.headers.forEach((v, k) => res.setHeader(k, v))
  res.end(await response.text())
})

server.listen(Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1')
