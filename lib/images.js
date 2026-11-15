// Hosted images: tethrhq.com/i/<name>.<ext>, for email signatures and pages.
// People upload them on the internal /images page (src/images.js) through
// /api/images (lib/images-api.js); the bytes live in a public Supabase Storage
// bucket and /i/* only forwards to it, so a new upload needs no deploy.
// The page imports this file too, so keep it free of secrets and I/O.
export const PUBLIC_IMAGES_BUCKET = 'public-images'

// vercel.json repeats this origin in its /i rewrite (it cannot import), so
// change both together.
export const PUBLIC_IMAGES_ORIGIN =
  `https://lkdmfnrxtpofqmvfltxq.supabase.co/storage/v1/object/public/${PUBLIC_IMAGES_BUCKET}`

// What people paste into a signature.
export const PUBLIC_IMAGE_BASE = 'https://tethrhq.com/i'

// The formats every mail client shows. SVG is left out on purpose: Gmail and
// Outlook don't render it, and it can carry script.
export const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024
export const MAX_NAME_LENGTH = 64

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// The name people choose: lowercase words joined by hyphens, e.g. "alex-signature"
export const isImageName = (name) =>
  typeof name === 'string' && name.length <= MAX_NAME_LENGTH && NAME.test(name)

// The stored file: "<name>.<png|jpg|gif>". Anything else never reaches storage.
export const PUBLIC_IMAGE_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:png|jpg|gif)$/

export const nameOfFile = (file) => file.replace(/\.[^.]+$/, '')

// "Alex Morgan Signature@2x.PNG" -> "alex-morgan-signature-2x"
export const nameFromFileName = (fileName) =>
  fileName
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_NAME_LENGTH)
    .replace(/-+$/, '')
