import { mergeJobs } from '../../lib/jobs-merge.js'
import { fetchJobs as fetchNotionJobs } from './notion.js'

// The HRMS roles, through this site's own /api/hrms-jobs (the server talks to
// the HRMS, so the browser needs no cross-origin access). Never throws: a
// missing HRMS leaves the Notion roles showing.
async function fetchHrmsJobs() {
  try {
    const res = await fetch('/api/hrms-jobs', { headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const data = await res.json()
    return Array.isArray(data?.jobs) ? data.jobs : []
  } catch (err) {
    console.error('HRMS roles unavailable:', err)
    return []
  }
}

// Every open role: HRMS first, then Notion. Notion stays until it is switched
// off; see lib/jobs-merge.js for how the two are combined.
// Throws only when Notion failed and the HRMS had nothing either, so the page
// still shows its "could not load" state instead of an empty board.
export async function fetchAllJobs() {
  let notionError = null
  const [hrms, notion] = await Promise.all([
    fetchHrmsJobs(),
    fetchNotionJobs().catch((err) => {
      notionError = err
      return []
    }),
  ])
  if (notionError && hrms.length === 0) throw notionError
  return mergeJobs(hrms, notion)
}
