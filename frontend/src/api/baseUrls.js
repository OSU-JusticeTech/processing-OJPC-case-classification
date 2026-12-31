// The UI talks to two backends: the Processing API (Python, /api/processing/*)
// and the Submission API (Spring Boot, /api/upload and /api/forms).
//
// In development the Vite proxy splits them by path prefix, so both base URLs
// are empty and the browser uses relative /api/... paths. Deployed, they are
// usually two different hosts, and a single base URL cannot address both. So
// the Processing base can be set separately.
//
// Resolution order for the Processing API:
//   VITE_PROCESSING_API_URL -> VITE_API_URL -> '' (relative)
//
// The middle step is what keeps a single-origin deployment working: if a
// gateway in front replicates the dev proxy's path split, set VITE_API_URL
// alone and both APIs resolve through it.

function clean(value) {
  // A trailing slash would produce '//api/...' once the path is appended.
  return (value ?? '').trim().replace(/\/+$/, '')
}

export function apiBaseUrls(env) {
  const submission = clean(env.VITE_API_URL)
  return { submission, processing: clean(env.VITE_PROCESSING_API_URL) || submission }
}

const urls = apiBaseUrls(import.meta.env)
export const SUBMISSION_API_URL = urls.submission
export const PROCESSING_API_URL = urls.processing
