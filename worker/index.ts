import type { JourneyEnv } from '../server/journeys.ts'
import { handleApiRequest } from '../server/handler.ts'

export default {
  async fetch(request: Request, env: JourneyEnv): Promise<Response> {
    return handleApiRequest(new URL(request.url), request.method, env, () =>
      request.text(),
    )
  },
}
