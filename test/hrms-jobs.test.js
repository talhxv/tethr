import { test } from 'node:test'
import assert from 'node:assert/strict'

import { fetchHrmsJobs, handle, toPageJob, toSiteJob } from '../lib/hrms-jobs.js'
import { mergeJobs } from '../lib/jobs-merge.js'

const feedJob = {
  id: 'posting-1',
  slug: 'senior-developer',
  title: 'Senior developer',
  department: 'Engineering',
  type: 'Full-time',
  location: 'Remote',
  tagline: 'Systems built right.',
  blurb: 'Build the platform.',
  doList: ['Ship features'],
  needList: ['5 years of TypeScript'],
  note: '',
  compensation: '$1,000–$1,500 per month',
  postedAt: '2026-12-01T09:00:00.000Z',
  closesOn: null,
  applyPath: '/apply/token-1',
}

const okFetch = (body) => async () => ({ ok: true, status: 200, json: async () => body })

test('maps a feed role to the site job record with an HRMS apply link', () => {
  const job = toSiteJob(feedJob, 'https://app.tethrhq.com/')
  assert.equal(job.id, 'hrms-posting-1')
  assert.equal(job.slug, 'senior-developer')
  assert.equal(job.applyUrl, 'https://app.tethrhq.com/apply/token-1')
  assert.deepEqual(job.doList, ['Ship features'])
  assert.deepEqual(job.tags, [])
  assert.equal(job.status, 'open')
})

test('a role with its own apply link uses it instead of the HRMS form', () => {
  const custom = toSiteJob({ ...feedJob, applyUrl: 'https://forms.gle/abc123', applyPath: null })
  assert.equal(custom.applyUrl, 'https://forms.gle/abc123')
  const unsafe = toSiteJob({ ...feedJob, applyUrl: 'javascript:alert(1)' }, 'https://app.tethrhq.com')
  assert.equal(unsafe.applyUrl, 'https://app.tethrhq.com/apply/token-1')
})

test('reads the feed from HRMS_API_URL', async () => {
  let requested = ''
  const jobs = await fetchHrmsJobs({
    env: { HRMS_API_URL: 'http://localhost:3000/', HRMS_APP_URL: 'http://localhost:5173' },
    fetchImpl: async (url) => {
      requested = url
      return okFetch({ jobs: [feedJob, { id: 'broken' }] })()
    },
  })
  assert.equal(requested, 'http://localhost:3000/public/job-postings')
  assert.equal(jobs.length, 1, 'a role without a title or slug is dropped')
  assert.equal(jobs[0].applyUrl, 'http://localhost:5173/apply/token-1')
})

test('an unreachable or failing HRMS yields no roles instead of an error', async () => {
  const original = console.error
  console.error = () => {}
  try {
    const down = await fetchHrmsJobs({
      env: {},
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
    })
    assert.deepEqual(down, [])
    const failing = await fetchHrmsJobs({ env: {}, fetchImpl: async () => ({ ok: false, status: 502 }) })
    assert.deepEqual(failing, [])
  } finally {
    console.error = original
  }
})

test('the API handler only answers GET', async () => {
  const { status } = await handle('POST')
  assert.equal(status, 405)
  const ok = await handle('GET', { env: {}, fetchImpl: okFetch({ jobs: [feedJob] }) })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.jobs.length, 1)
})

test('the SEO page job carries a Pay line the salary parser can read', () => {
  const page = toPageJob(toSiteJob(feedJob))
  assert.equal(page.title, 'Senior developer')
  assert.equal(page.created, '2026-12-01T09:00:00.000Z')
  assert.match(page.description.full, /^Pay: \$1,000–\$1,500 per month$/m)
  assert.match(page.description.full, /What you'll do:\n- Ship features/)
  assert.equal(page.description.blurb, 'Systems built right. Build the platform.')
})

test('HRMS roles come first and replace a Notion role at the same slug', () => {
  const merged = mergeJobs(
    [{ slug: 'senior-developer', source: 'hrms' }],
    [
      { slug: 'senior-developer', source: 'notion' },
      { slug: 'designer', source: 'notion' },
    ],
  )
  assert.deepEqual(
    merged.map((job) => `${job.slug}:${job.source}`),
    ['senior-developer:hrms', 'designer:notion'],
  )
})
