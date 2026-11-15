// The /api/images API, once. api/images.js (Vercel), server.js (Docker) and
// the Vite dev middleware are thin wrappers around respond() / handle().
//
//   GET    /api/images              list what is uploaded (also checks the password)
//   POST   /api/images              { name, type, data: base64 } -> stores <name>.<ext>
//   DELETE /api/images?file=<file>  removes one
//
// Every call needs the shared password in the X-Images-Password header. The
// Supabase service-role key stays on the server; the browser never sees it.
import { createHash, timingSafeEqual } from 'node:crypto'
import {
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  PUBLIC_IMAGES_BUCKET,
  PUBLIC_IMAGES_ORIGIN,
  PUBLIC_IMAGE_FILE,
  isImageName,
  nameOfFile,
} from './images.js'

const STORAGE = `${new URL(PUBLIC_IMAGES_ORIGIN).origin}/storage/v1`
const REQUEST_TIMEOUT_MS = 10_000
// Slows down guessing the shared password
const WRONG_PASSWORD_DELAY_MS = 600

// The first bytes of each format, so a renamed file can't pass as an image
const SIGNATURES = {
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/gif': [0x47, 0x49, 0x46, 0x38],
}
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

const json = (status, body) => ({ status, body })
const logError = (what, err) => console.error(`[images] ${what}:`, err?.message ?? err)

const headerOf = (headers, name) => {
  const key = Object.keys(headers ?? {}).find((k) => k.toLowerCase() === name)
  const value = key === undefined ? undefined : headers[key]
  return Array.isArray(value) ? value[0] : value
}

// Hashing first gives both sides the same length, which timingSafeEqual needs
const samePassword = (given, expected) =>
  timingSafeEqual(
    createHash('sha256').update(String(given ?? '')).digest(),
    createHash('sha256').update(expected).digest(),
  )

const startsWith = (bytes, signature) => signature.every((byte, i) => bytes[i] === byte)

function storage({ fetch, serviceKey }) {
  const call = (path, init = {}) =>
    fetch(`${STORAGE}${path}`, {
      ...init,
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, ...init.headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

  return {
    async list() {
      const response = await call(`/object/list/${PUBLIC_IMAGES_BUCKET}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prefix: '', limit: 1000, offset: 0, sortBy: { column: 'created_at', order: 'desc' } }),
      })
      if (!response.ok) throw new Error(`list answered ${response.status}: ${await response.text()}`)
      const items = await response.json()
      return items
        .filter((item) => PUBLIC_IMAGE_FILE.test(item.name))
        .map((item) => ({
          file: item.name,
          size: item.metadata?.size ?? null,
          type: item.metadata?.mimetype ?? null,
          createdAt: item.created_at ?? null,
        }))
    },

    // -> 'stored' | 'taken'
    async upload(file, type, bytes) {
      const response = await call(`/object/${PUBLIC_IMAGES_BUCKET}/${file}`, {
        method: 'POST',
        // x-upsert false: an existing file is refused, never replaced
        headers: { 'content-type': type, 'x-upsert': 'false', 'cache-control': 'max-age=3600' },
        body: bytes,
      })
      if (response.ok) return 'stored'
      const text = await response.text()
      // Older Storage versions answer 400 with "Duplicate" in the body
      if (response.status === 409 || /duplicate|already exists/i.test(text)) return 'taken'
      throw new Error(`upload answered ${response.status}: ${text}`)
    },

    async remove(file) {
      const response = await call(`/object/${PUBLIC_IMAGES_BUCKET}/${file}`, { method: 'DELETE' })
      // Already gone counts as removed
      if (response.ok || response.status === 404 || response.status === 400) return
      throw new Error(`delete answered ${response.status}: ${await response.text()}`)
    },
  }
}

async function listImages(store) {
  try {
    return json(200, { images: await store.list() })
  } catch (err) {
    logError('list', err)
    return json(502, { error: 'storage_unavailable' })
  }
}

async function uploadImage(store, body) {
  const { name, type, data } = body ?? {}
  const extension = IMAGE_TYPES[type]
  if (!isImageName(name)) return json(400, { error: 'invalid_name' })
  if (!extension) return json(400, { error: 'invalid_type' })
  if (typeof data !== 'string' || !BASE64.test(data)) return json(400, { error: 'invalid_file' })

  const bytes = Buffer.from(data, 'base64')
  if (bytes.length === 0 || !startsWith(bytes, SIGNATURES[type])) return json(400, { error: 'invalid_file' })
  if (bytes.length > MAX_IMAGE_BYTES) return json(413, { error: 'too_large' })

  const file = `${name}.${extension}`
  try {
    // One name, one image: "logo.png" also blocks "logo.jpg", so a link
    // never silently means a different picture
    const existing = await store.list()
    if (existing.some((image) => nameOfFile(image.file) === name)) return json(409, { error: 'name_taken' })
    if ((await store.upload(file, type, bytes)) === 'taken') return json(409, { error: 'name_taken' })
    return json(201, { file })
  } catch (err) {
    logError('upload', err)
    return json(502, { error: 'storage_unavailable' })
  }
}

async function deleteImage(store, query) {
  const file = query?.file
  if (typeof file !== 'string' || !PUBLIC_IMAGE_FILE.test(file)) return json(400, { error: 'invalid_file' })
  try {
    await store.remove(file)
    return json(200, { deleted: file })
  } catch (err) {
    logError('delete', err)
    return json(502, { error: 'storage_unavailable' })
  }
}

const ROUTES = { GET: listImages, POST: uploadImage, DELETE: deleteImage }

/* request is { headers, query }. deps lets the tests swap the network, the
   environment and the wrong-password delay. */
export async function handle(method, body, request = {}, deps = {}) {
  const env = deps.env ?? process.env
  const password = env.IMAGES_PASSWORD || ''
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || ''
  const route = ROUTES[method]
  if (!route) return json(405, { error: 'method_not_allowed' })
  if (!password || !serviceKey) {
    logError('not set up', `${[!password && 'IMAGES_PASSWORD', !serviceKey && 'SUPABASE_SERVICE_ROLE_KEY'].filter(Boolean).join(', ')} missing`)
    return json(503, { error: 'not_configured' })
  }
  if (!samePassword(headerOf(request.headers, 'x-images-password'), password)) {
    const delay = deps.wrongPasswordDelayMs ?? WRONG_PASSWORD_DELAY_MS
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
    return json(401, { error: 'wrong_password' })
  }
  if (typeof body === 'string') {
    try { body = JSON.parse(body) } catch { body = null }
  }
  const store = storage({ fetch: deps.fetch ?? globalThis.fetch, serviceKey })
  return method === 'DELETE' ? route(store, request.query) : route(store, body)
}

// For the Vercel function and Express, whose res objects share this shape
export async function respond(req, res) {
  const query = req.query ?? Object.fromEntries(new URL(req.url ?? '/', 'http://localhost').searchParams)
  const { status, body } = await handle(req.method, req.body, { headers: req.headers, query })
  res.setHeader('Cache-Control', 'no-store')
  res.status(status).json(body)
}
