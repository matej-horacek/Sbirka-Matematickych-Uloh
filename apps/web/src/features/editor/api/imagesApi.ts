import { ApiError } from '../../../../shared/api/http'
import type { Asset } from '../types'

/** What POST /assets accepts (openapi 3.2.0): the type is read from the file's bytes. */
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

/** The server default is 5 MiB (413 FILE_TOO_LARGE above that). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

const API_BASE = '/api/v1'

// The API's rules for every call (openapi.yaml, "Authentication"): cookies are
// sent with `credentials: 'include'`, and a POST needs X-Requested-With (CSRF).
const HEADERS = { 'X-Requested-With': 'XMLHttpRequest' }

function post(path: string, body?: FormData): Promise<Response> {
  // No Content-Type on purpose: for a FormData body the browser sets
  // multipart/form-data together with its boundary.
  return fetch(`${API_BASE}${path}`, {
    method: 'POST',
    body,
    credentials: 'include',
    headers: HEADERS,
  })
}

export const imagesApi = {
  /**
   * POST /assets (multipart/form-data) -> 201 + the Asset.
   *
   * Exactly one file in the field `file` and NOTHING else: the contract has
   * `additionalProperties: false`, any other field is a 400 VALIDATION_FAILED.
   * Several images = several requests. The returned `id` goes into the Markdown
   * as `img:<id>`; the image itself is never embedded as Base64.
   *
   * This uses `fetch` directly instead of `http()`: the shared `http()` sent
   * the body as JSON (`{"file":{}}`), so the server never saw a file ("File is
   * required"). It repeats the two things `http()` does that matter here: the
   * 401 -> POST /auth/refresh -> retry-once flow, and the ApiError type.
   */
  async upload(file: File): Promise<Asset> {
    const body = new FormData()
    body.append('file', file, file.name)

    let response = await post('/assets', body)

    if (response.status === 401) {
      const refreshed = await post('/auth/refresh')
      if (refreshed.ok) response = await post('/assets', body)
    }

    if (!response.ok) {
      const problem = await response.json().catch(() => null)

      throw new ApiError(
        response.status,
        problem?.detail ?? problem?.title ?? 'Obrázek se nepodařilo nahrát.',
        problem,
      )
    }

    return (await response.json()) as Asset
  },
}
