// /images: the internal page for hosting images on tethrhq.com/i/<name>.<ext>.
// Unlocked with the shared password; the API is /api/images (lib/images-api.js).
import './images.css'
import {
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MAX_NAME_LENGTH,
  PUBLIC_IMAGE_BASE,
  isImageName,
  nameFromFileName,
  nameOfFile,
} from '../lib/images.js'

const PASSWORD_KEY = 'tethr-images-password'
const ACCEPT = Object.keys(IMAGE_TYPES).join(',')
// Non-breaking space keeps a number and its unit together
const formatBytes = (bytes) =>
  bytes < 1024 ? `${bytes} B`
    : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

// sessionStorage can be missing or throw (private windows, blocked storage)
const session = {
  get: () => { try { return sessionStorage.getItem(PASSWORD_KEY) ?? '' } catch { return '' } },
  set: (value) => { try { sessionStorage.setItem(PASSWORD_KEY, value) } catch { /* stays in memory */ } },
  clear: () => { try { sessionStorage.removeItem(PASSWORD_KEY) } catch { /* nothing kept */ } },
}

let password = session.get()

document.querySelector('#app').innerHTML = `
<main class="img-page">
  <header class="img-head">
    <a class="img-brand" href="/">Tethr</a>
    <h1 class="img-title">Images</h1>
    <p class="img-sub">Upload an image and get a tethrhq.com link for email signatures. Anything uploaded here is public: anyone with the link can open it.</p>
  </header>

  <form class="img-card" id="unlock" novalidate hidden>
    <h2 class="img-card__title">Sign in</h2>
    <div class="img-field">
      <label class="img-label" for="unlockPassword">Password</label>
      <input class="img-input" id="unlockPassword" name="password" type="password" autocomplete="current-password" required />
    </div>
    <p class="img-error" id="unlockError" aria-live="polite"></p>
    <button class="img-button" type="submit" id="unlockSubmit">Sign in</button>
  </form>

  <div id="tool" hidden>
    <form class="img-card" id="upload" novalidate>
      <h2 class="img-card__title">Upload an image</h2>
      <div class="img-field">
        <label class="img-label" for="uploadFile">Image</label>
        <input class="img-file" id="uploadFile" name="file" type="file" accept="${ACCEPT}" aria-describedby="uploadFileHint" />
        <p class="img-hint" id="uploadFileHint">PNG, JPG or GIF, up to ${formatBytes(MAX_IMAGE_BYTES)}. For a signature, around 240&nbsp;×&nbsp;64&nbsp;px works well.</p>
      </div>
      <div class="img-field">
        <label class="img-label" for="uploadName">Name</label>
        <input class="img-input" id="uploadName" name="name" type="text" maxlength="${MAX_NAME_LENGTH}"
          autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="alex-signature…" aria-describedby="uploadNameHint" />
        <p class="img-hint" id="uploadNameHint">Lowercase letters, numbers and hyphens.</p>
      </div>
      <p class="img-error" id="uploadError" aria-live="polite"></p>
      <button class="img-button" type="submit" id="uploadSubmit">Upload</button>
    </form>

    <section class="img-card" aria-labelledby="listTitle">
      <h2 class="img-card__title" id="listTitle">Uploaded images</h2>
      <p class="img-status" id="listStatus" aria-live="polite"></p>
      <ul class="img-list" id="list"></ul>
    </section>

    <p class="img-foot"><button class="img-link-button" type="button" id="signOut">Sign out</button></p>
  </div>
  <p class="sr-only" id="announce" aria-live="polite"></p>
</main>
`

const $ = (id) => document.getElementById(id)
const unlockForm = $('unlock')
const tool = $('tool')
const fileInput = $('uploadFile')
const nameInput = $('uploadName')
const nameHint = $('uploadNameHint')
const uploadError = $('uploadError')
const uploadSubmit = $('uploadSubmit')
const list = $('list')
const listStatus = $('listStatus')
const announce = $('announce')

const ERRORS = {
  wrong_password: 'That password is not right.',
  not_configured: 'Image hosting is not set up on this site yet.',
  storage_unavailable: 'Storage did not answer. Try again in a minute.',
  name_taken: 'That name is already used. Pick another one.',
  invalid_name: 'Use lowercase letters, numbers and hyphens only.',
  invalid_type: 'Only PNG, JPG and GIF images work in email.',
  invalid_file: 'That file is not a PNG, JPG or GIF image.',
  too_large: `The image is over ${formatBytes(MAX_IMAGE_BYTES)}. Make it smaller first.`,
}
const messageFor = (error) => ERRORS[error] ?? 'Something went wrong. Try again.'

async function api(method, { body, query = '' } = {}) {
  let response
  try {
    response = await fetch(`/api/images${query}`, {
      method,
      headers: { 'x-images-password': password, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    return { ok: false, error: 'network' }
  }
  const data = await response.json().catch(() => ({}))
  if (response.status === 401) lock('wrong_password')
  return response.ok ? { ok: true, data } : { ok: false, error: data.error ?? 'unknown' }
}

// ---- Sign in ---------------------------------------------------------------

function lock(error) {
  password = ''
  session.clear()
  tool.hidden = true
  unlockForm.hidden = false
  $('unlockError').textContent = error ? messageFor(error) : ''
  $('unlockPassword').focus()
}

async function unlock(candidate) {
  password = candidate
  const result = await api('GET')
  if (!result.ok) {
    if (result.error !== 'wrong_password') lock(result.error === 'network' ? null : result.error)
    if (result.error === 'network') $('unlockError').textContent = 'Could not reach the site. Check your connection.'
    return false
  }
  session.set(candidate)
  unlockForm.hidden = true
  tool.hidden = false
  render(result.data.images)
  return true
}

unlockForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const input = $('unlockPassword')
  if (!input.value) {
    $('unlockError').textContent = 'Enter the password.'
    input.focus()
    return
  }
  const button = $('unlockSubmit')
  button.disabled = true
  button.textContent = 'Signing in…'
  if (await unlock(input.value)) input.value = ''
  button.disabled = false
  button.textContent = 'Sign in'
})

$('signOut').addEventListener('click', () => lock(null))

// ---- Upload ----------------------------------------------------------------

const extensionOf = (file) => IMAGE_TYPES[file?.type] ?? 'png'
// The name follows the chosen file until someone types their own
let nameEdited = false

function showLinkPreview() {
  const name = nameInput.value
  nameHint.textContent = isImageName(name)
    ? `Your link: ${PUBLIC_IMAGE_BASE}/${name}.${extensionOf(fileInput.files[0])}`
    : 'Lowercase letters, numbers and hyphens.'
}

fileInput.addEventListener('change', () => {
  uploadError.textContent = ''
  const file = fileInput.files[0]
  if (file && !nameEdited) nameInput.value = nameFromFileName(file.name)
  showLinkPreview()
})
nameInput.addEventListener('input', () => {
  nameEdited = nameInput.value !== ''
  uploadError.textContent = ''
  showLinkPreview()
})

const readAsBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

function fail(message, field) {
  uploadError.textContent = message
  field?.focus()
}

$('upload').addEventListener('submit', async (event) => {
  event.preventDefault()
  const file = fileInput.files[0]
  const name = nameInput.value.trim()
  if (!file) return fail('Choose an image.', fileInput)
  if (!IMAGE_TYPES[file.type]) return fail(ERRORS.invalid_type, fileInput)
  if (file.size > MAX_IMAGE_BYTES) return fail(ERRORS.too_large, fileInput)
  if (!name) return fail('Give it a name.', nameInput)
  if (!isImageName(name)) return fail(ERRORS.invalid_name, nameInput)

  uploadSubmit.disabled = true
  uploadSubmit.textContent = 'Uploading…'
  uploadError.textContent = ''
  const result = await api('POST', { body: { name, type: file.type, data: await readAsBase64(file) } })
  uploadSubmit.disabled = false
  uploadSubmit.textContent = 'Upload'

  if (!result.ok) {
    if (result.error === 'wrong_password') return
    return fail(result.error === 'network' ? 'Could not reach the site. Check your connection.' : messageFor(result.error),
      ['name_taken', 'invalid_name'].includes(result.error) ? nameInput : fileInput)
  }
  $('upload').reset()
  nameEdited = false
  showLinkPreview()
  announce.textContent = `Uploaded. Link: ${PUBLIC_IMAGE_BASE}/${result.data.file}`
  await refresh(result.data.file)
})

// ---- List ------------------------------------------------------------------

async function refresh(highlight) {
  const result = await api('GET')
  if (result.ok) render(result.data.images, highlight)
  else if (result.error !== 'wrong_password') listStatus.textContent = messageFor(result.error)
}

function render(images, highlight) {
  listStatus.textContent = images.length ? '' : 'Nothing uploaded yet.'
  list.innerHTML = images.map((image) => {
    const url = `${PUBLIC_IMAGE_BASE}/${image.file}`
    // The page loads previews through its own /i route (the dev proxy locally);
    // the version stops a re-used name showing the old picture
    const preview = `/i/${encodeURIComponent(image.file)}?v=${encodeURIComponent(image.createdAt ?? '')}`
    const details = [image.size != null && formatBytes(image.size), image.createdAt && dateFormat.format(new Date(image.createdAt))]
      .filter(Boolean).join(' · ')
    return `
      <li class="img-item${image.file === highlight ? ' is-new' : ''}" data-file="${esc(image.file)}">
        <img class="img-thumb" src="${esc(preview)}" alt="" width="96" height="48" loading="lazy" decoding="async" />
        <div class="img-item__body">
          <a class="img-url" href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>
          <p class="img-meta">${esc(details)}</p>
        </div>
        <div class="img-actions">
          <button class="img-small" type="button" data-action="copy-link">Copy link</button>
          <button class="img-small" type="button" data-action="copy-html">Copy HTML</button>
          <button class="img-small img-small--danger" type="button" data-action="delete" aria-label="Delete ${esc(image.file)}">Delete</button>
        </div>
      </li>`
  }).join('')
}

// Ready to paste into a signature. width/height stop Outlook resizing it;
// block display and no border stop gaps and blue outlines.
function signatureHtml(item, url) {
  const thumb = item.querySelector('.img-thumb')
  const size = thumb?.naturalWidth ? ` width="${thumb.naturalWidth}" height="${thumb.naturalHeight}"` : ''
  const alt = nameOfFile(item.dataset.file).replace(/-/g, ' ')
  return `<img src="${url}" alt="${esc(alt)}"${size} style="display:block;border:0;">`
}

async function copy(text, label) {
  try {
    await navigator.clipboard.writeText(text)
    announce.textContent = `${label} copied.`
  } catch {
    announce.textContent = `Could not copy. Select the text and copy it yourself: ${text}`
  }
}

list.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]')
  if (!button) return
  const item = button.closest('.img-item')
  const file = item.dataset.file
  const url = `${PUBLIC_IMAGE_BASE}/${file}`
  const action = button.dataset.action

  if (action === 'copy-link') return copy(url, 'Link')
  if (action === 'copy-html') return copy(signatureHtml(item, url), 'HTML')
  if (action === 'delete') {
    if (!confirm(`Delete ${file}? Any signature or page using this link will show a broken image.`)) return
    button.disabled = true
    const result = await api('DELETE', { query: `?file=${encodeURIComponent(file)}` })
    if (!result.ok) {
      button.disabled = false
      if (result.error !== 'wrong_password') announce.textContent = messageFor(result.error)
      return
    }
    announce.textContent = `${file} deleted.`
    await refresh()
  }
})

// ---- Start -----------------------------------------------------------------

if (password) {
  unlock(password)
} else {
  lock(null)
}
