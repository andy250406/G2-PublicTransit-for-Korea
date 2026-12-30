import type { GoogleRoutesEnv } from '../server/google-transit.ts'
import { handleApiRequest } from '../server/handler.ts'

export default {
  async fetch(request: Request, env: GoogleRoutesEnv): Promise<Response> {
    return handleApiRequest(
      new URL(request.url),
      request.method,
      () => request.text(),
      env,
    )
  },
}
