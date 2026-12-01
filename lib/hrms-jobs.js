// Open roles posted in the Tethr HRMS (Hiring → Job postings), read from its
// public careers feed: GET <HRMS_API_URL>/public/job-postings. The feed lists
// only live roles switched on for the website, already in the shape the
// positions page renders, so the site shows them next to the Notion roles.
//
// Server-side only (it reads process.env). The browser gets these roles
// through /api/hrms-jobs: api/hrms-jobs.js on Vercel, the route in server.js on
// Docker and the hrms-jobs middleware in vite.config.js. The SEO route for
// /positions/<slug> also falls back to it when Notion has no role at that slug.
//
// Env: HRMS_API_URL (default https://api.tethrhq.com) and HRMS_APP_URL, the web
// app that hosts the application form (default https://app.tethrhq.com).

const DEFAULT_API_URL = 'https://api.tethrhq.com'
const DEFAULT_APP_URL = 'https://app.tethrhq.com'
const TIMEOUT_MS = 5000

const trimSlash = (url) => String(url).replace(/\/+$/, '')

// A role's own apply link, if it is a web address.
const webUrl = (url) => (/^https?:\/\//i.test(url ?? '') ? url : '')

// One feed role -> the site's job record (the same fields as mapPage in
// src/lib/notion.js). The apply link is the role's own link when the HRMS sends
// one, otherwise the HRMS application form.
export function toSiteJob(feedJob, appUrl = DEFAULT_APP_URL) {
  return {
    id:           `hrms-${feedJob.id}`,
    title:        feedJob.title ?? '',
    slug:         feedJob.slug ?? '',
    department:   feedJob.department ?? '',
    type:         feedJob.type ?? '',
    location:     feedJob.location || 'Remote',
    tagline:      feedJob.tagline ?? '',
    blurb:        feedJob.blurb ?? '',
    doList:       Array.isArray(feedJob.doList) ? feedJob.doList : [],
    needList:     Array.isArray(feedJob.needList) ? feedJob.needList : [],
    note:         feedJob.note ?? '',
    compensation: feedJob.compensation ?? '',
    tags:         [],
    applyUrl:     webUrl(feedJob.applyUrl)
      || (feedJob.applyPath ? `${trimSlash(appUrl)}${feedJob.applyPath}` : ''),
    postedAt:     feedJob.postedAt ?? null,
    status:       'open',
    source:       'hrms',
  }
}

// Every live HRMS role, or [] when the HRMS is unreachable: the Notion roles
// must keep showing even if the HRMS is down.
export async function fetchHrmsJobs({ env = process.env, fetchImpl = fetch } = {}) {
  const apiUrl = trimSlash(env.HRMS_API_URL || DEFAULT_API_URL)
  const appUrl = env.HRMS_APP_URL || DEFAULT_APP_URL
  try {
    const res = await fetchImpl(`${apiUrl}/public/job-postings`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) {
      console.error('HRMS careers feed error:', res.status)
      return []
    }
    const data = await res.json()
    return (Array.isArray(data?.jobs) ? data.jobs : [])
      .filter((job) => job && job.title && job.slug)
      .map((job) => toSiteJob(job, appUrl))
  } catch (err) {
    console.error('HRMS careers feed unreachable:', err?.message ?? err)
    return []
  }
}

// The shape the /positions/<slug> SEO route works with. `full` is written in
// the same layout as a Notion description so the route's Pay-line parser
// reads the salary for the JobPosting JSON-LD.
export function toPageJob(job) {
  const lines = [job.tagline, job.blurb].filter(Boolean)
  if (job.doList.length) lines.push('', "What you'll do:", ...job.doList.map((item) => `- ${item}`))
  if (job.needList.length) lines.push('', 'What we need:', ...job.needList.map((item) => `- ${item}`))
  if (job.note) lines.push('', `Note: ${job.note}`)
  if (job.compensation) lines.push(`Pay: ${job.compensation}`)
  return {
    created:     job.postedAt ?? new Date().toISOString(),
    title:       job.title,
    type:        job.type,
    location:    job.location,
    status:      'open',
    description: {
      blurb: [job.tagline, job.blurb].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(),
      full:  lines.join('\n').trim(),
    },
  }
}

export async function findHrmsPageJob(slug, options) {
  const job = (await fetchHrmsJobs(options)).find((j) => j.slug === slug)
  return job ? toPageJob(job) : null
}

// GET /api/hrms-jobs, shared by every wrapper. Cached briefly at the edge; the
// feed itself is cached for a minute by the HRMS.
export async function handle(method, options) {
  if (method !== 'GET') return { status: 405, body: { error: 'Method not allowed' } }
  return { status: 200, body: { jobs: await fetchHrmsJobs(options) } }
}

export async function respond(req, res) {
  const { status, body } = await handle(req.method)
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300')
  res.statusCode = status
  res.end(JSON.stringify(body))
}
