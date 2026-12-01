// Leads in the Tethr HRMS (Leads page), the replacement for the Notion leads
// database. Same three calls as notion.js, over the HRMS's server-to-server
// endpoints: POST/GET /integrations/website/leads. Server-side only — the
// token must never reach the browser.
import { hrmsLeadsConfig } from './config.js'

const TIMEOUT_MS = 8000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Lead ids arrive from the browser — check the shape before one goes in a URL
export const isLeadId = (id) => typeof id === 'string' && UUID_RE.test(id)

async function hrms(path, { method = 'GET', body } = {}) {
  const cfg = hrmsLeadsConfig()
  if (!cfg) throw new Error('The HRMS is not configured: set HRMS_LEADS_TOKEN')

  const res = await fetch(`${cfg.apiUrl}/integrations/website/leads${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    // The status and the HRMS's own message only: neither holds the token
    const err = new Error(`HRMS ${method} lead failed (${res.status}): ${[data.message].flat().join('; ')}`)
    err.status = res.status
    throw err
  }
  return data
}

// -> the new lead's id
export async function createLead(lead, { verified = true } = {}) {
  const { name, title, company, email, challenge, headcount, timeline } = lead
  const { id } = await hrms('', { method: 'POST', body: { name, title, company, email, challenge, headcount, timeline, verified } })
  if (!isLeadId(id)) throw new Error('HRMS answered without a lead id')
  return id
}

// -> { id, url, name, company, title, email, headcount, booked, unverified }, or null when there is no such lead
export async function getLead(id) {
  let lead
  try {
    lead = await hrms(`/${id}`)
  } catch (err) {
    if (err.status === 404) return null
    throw err
  }
  // url is the lead's page in the HRMS; the calendar event links to it
  return { ...lead, url: `${hrmsLeadsConfig().appUrl}/leads?lead=${lead.id}` }
}

export async function markBooked(id, { start, end, meetLink, eventId }) {
  await hrms(`/${id}/booking`, { method: 'POST', body: { start, end, meetLink: meetLink || null, eventId } })
}
