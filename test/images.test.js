import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handle } from '../lib/images-api.js'
import { isImageName, nameFromFileName } from '../lib/images.js'

const ENV = { IMAGES_PASSWORD: 'correct horse battery staple', SUPABASE_SERVICE_ROLE_KEY: 'service-key' }
const AUTH = { headers: { 'x-images-password': ENV.IMAGES_PASSWORD } }
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64')
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]).toString('base64')

// A stand-in for Supabase Storage that records every call
function fakeStorage({ files = [], uploadStatus = 200, uploadBody = '{}' } = {}) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body })
    if (url.includes('/object/list/')) {
      return new Response(JSON.stringify(files.map((name) => ({
        name, id: name, created_at: '2026-11-15T09:00:00Z', metadata: { size: 1200, mimetype: 'image/png' },
      }))), { status: 200 })
    }
    if (init.method === 'POST') return new Response(uploadBody, { status: uploadStatus })
    return new Response('{}', { status: 200 })
  }
  return { fetch, calls }
}
const call = (method, body, request, storage = fakeStorage(), env = ENV) =>
  handle(method, body, request, { env, fetch: storage.fetch, wrongPasswordDelayMs: 0 })

test('every call needs the shared password', async () => {
  const storage = fakeStorage()
  assert.deepEqual(await call('GET', null, {}, storage), { status: 401, body: { error: 'wrong_password' } })
  assert.equal((await call('GET', null, { headers: { 'x-images-password': 'guess' } }, storage)).status, 401)
  assert.equal(storage.calls.length, 0)
})

test('without the password or the storage key set, nothing is reachable', async () => {
  assert.equal((await call('GET', null, AUTH, fakeStorage(), { ...ENV, IMAGES_PASSWORD: '' })).status, 503)
  assert.equal((await call('GET', null, AUTH, fakeStorage(), { ...ENV, SUPABASE_SERVICE_ROLE_KEY: '' })).status, 503)
})

test('lists uploaded images and skips anything that is not one', async () => {
  const { status, body } = await call('GET', null, AUTH, fakeStorage({ files: ['logo.png', '.emptyFolderPlaceholder'] }))
  assert.equal(status, 200)
  assert.deepEqual(body.images, [{ file: 'logo.png', size: 1200, type: 'image/png', createdAt: '2026-11-15T09:00:00Z' }])
})

test('stores an upload as <name>.<ext> without ever overwriting', async () => {
  const storage = fakeStorage()
  const { status, body } = await call('POST', { name: 'alex-signature', type: 'image/jpeg', data: JPEG }, AUTH, storage)
  assert.equal(status, 201)
  assert.deepEqual(body, { file: 'alex-signature.jpg' })
  const upload = storage.calls.find((c) => c.method === 'POST' && !c.url.includes('/list/'))
  assert.equal(upload.url, 'https://lkdmfnrxtpofqmvfltxq.supabase.co/storage/v1/object/public-images/alex-signature.jpg')
  assert.equal(upload.headers['x-upsert'], 'false')
  assert.equal(upload.headers.authorization, 'Bearer service-key')
})

test('a name is taken whatever its extension', async () => {
  const storage = fakeStorage({ files: ['logo.jpg'] })
  assert.deepEqual(await call('POST', { name: 'logo', type: 'image/png', data: PNG }, AUTH, storage),
    { status: 409, body: { error: 'name_taken' } })
})

test('a name another upload claimed a moment ago is reported as taken', async () => {
  const storage = fakeStorage({ uploadStatus: 400, uploadBody: '{"statusCode":"409","error":"Duplicate"}' })
  assert.equal((await call('POST', { name: 'logo', type: 'image/png', data: PNG }, AUTH, storage)).status, 409)
})

test('refuses bad names, SVG, renamed files and anything over 2 MB', async () => {
  for (const name of ['Logo', 'my logo', '-logo', 'logo--v2', '../logo', 'logo.png', 'a'.repeat(65)]) {
    assert.equal((await call('POST', { name, type: 'image/png', data: PNG }, AUTH)).body.error, 'invalid_name', name)
  }
  assert.equal((await call('POST', { name: 'logo', type: 'image/svg+xml', data: PNG }, AUTH)).body.error, 'invalid_type')
  // A JPEG sent as a PNG, and text that is not base64
  assert.equal((await call('POST', { name: 'logo', type: 'image/png', data: JPEG }, AUTH)).body.error, 'invalid_file')
  assert.equal((await call('POST', { name: 'logo', type: 'image/png', data: '<svg>' }, AUTH)).body.error, 'invalid_file')

  const big = Buffer.alloc(2 * 1024 * 1024 + 1)
  big.set([0x89, 0x50, 0x4e, 0x47])
  assert.deepEqual(await call('POST', { name: 'logo', type: 'image/png', data: big.toString('base64') }, AUTH),
    { status: 413, body: { error: 'too_large' } })
})

test('deletes one image, and only a real image file name', async () => {
  const storage = fakeStorage()
  assert.deepEqual(await call('DELETE', null, { ...AUTH, query: { file: 'logo.png' } }, storage),
    { status: 200, body: { deleted: 'logo.png' } })
  assert.equal(storage.calls[0].url, 'https://lkdmfnrxtpofqmvfltxq.supabase.co/storage/v1/object/public-images/logo.png')
  assert.equal((await call('DELETE', null, { ...AUTH, query: { file: '../secret' } }, storage)).status, 400)
})

test('storage trouble is a 502, never a crash', async () => {
  const fetch = async () => { throw new Error('offline') }
  const { status, body } = await handle('GET', null, AUTH, { env: ENV, fetch, wrongPasswordDelayMs: 0 })
  assert.deepEqual({ status, body }, { status: 502, body: { error: 'storage_unavailable' } })
})

test('suggests a name from the file name', () => {
  assert.equal(nameFromFileName('Alex Morgan Signature@2x.PNG'), 'alex-morgan-signature-2x')
  assert.ok(isImageName(nameFromFileName('Logo (final).png')))
})
