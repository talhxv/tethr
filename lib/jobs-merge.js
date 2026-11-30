// Combines the roles from the HRMS with the roles still kept in Notion while
// both sources run side by side. The HRMS is where roles are posted from now
// on, so when both have a role at the same URL slug the HRMS one is shown and
// the Notion copy is dropped. Pure and free of I/O: the positions page imports
// it in the browser.
export function mergeJobs(hrmsJobs, notionJobs) {
  const taken = new Set(hrmsJobs.map((job) => job.slug))
  return [...hrmsJobs, ...notionJobs.filter((job) => !taken.has(job.slug))]
}
