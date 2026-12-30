import { handleApiRequest } from '../server/handler.ts'

export default {
  async fetch(request: Request): Promise<Response> {
    return handleApiRequest(new URL(request.url), request.method, () =>
      request.text(),
    )
  },
}
