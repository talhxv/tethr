import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.HRMS_LEADS_TOKEN = 'test-token'
process.env.HRMS_API_URL = 'http://hrms.test/'
process.env.HRMS_APP_URL = 'http://app.test'
const { createLead, getLead, markBooked, isLeadId } = await import('../lib/booking/hrms.js')

const ID = '3f336375-1b29-413d-8270-d3075740ab2c'
const lead = { name: 'Alex Morgan', title: 'Founder', company: 'Example Co', email: 'alex@example.com', challenge: 'Hiring takes too long', headcount: '2-5', timeline: 'ASAP' }

const answering = (status, body) => {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url, ...init })
    return { ok: status < 300, status, json: async () => body }
  }
  return calls
}

test('creates a lead with the token, sending only the lead fields', async () => {
  const calls = answering(201, { id: ID })
  assert.equal(await createLead({ ...lead, extra: 'dropped' }, { verified: false }), ID)
  assert.equal(calls[0].url, 'http://hrms.test/integrations/website/leads')
  assert.equal(calls[0].headers.Authorization, 'Bearer test-token')
  assert.deepEqual(JSON.parse(calls[0].body), { ...lead, verified: false })
})

test('reads a lead with a link to its HRMS page, and null when unknown', async () => {
  answering(200, { id: ID, ...lead, booked: false, unverified: false })
  assert.equal((await getLead(ID)).url, `http://app.test/leads?lead=${ID}`)
  answering(404, { message: 'Lead not found' })
  assert.equal(await getLead(ID), null)
})

test('a failing HRMS throws instead of passing as success', async () => {
  answering(401, { message: 'Authentication required' })
  await assert.rejects(createLead(lead), /401/)
  await assert.rejects(getLead(ID), /401/)
})

test('records a booking', async () => {
  const calls = answering(201, {})
  await markBooked(ID, { start: '2030-01-07T09:00:00.000Z', end: '2030-01-07T09:30:00.000Z', meetLink: '', eventId: 'event-1' })
  assert.equal(calls[0].url, `http://hrms.test/integrations/website/leads/${ID}/booking`)
  assert.equal(JSON.parse(calls[0].body).meetLink, null)
})

test('only a UUID is accepted as a lead id', () => {
  assert.ok(isLeadId(ID))
  for (const bad of ['', '../etc', ID.replace(/-/g, ''), null]) assert.ok(!isLeadId(bad))
})
