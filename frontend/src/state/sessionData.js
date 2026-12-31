let version = 0
const objectUrls = new Set()

export function sessionVersion() { return version }

export function assertSessionVersion(expected) {
  if (expected !== version) throw new Error('This session has ended. Sign in again.')
}

export function createSessionObjectUrl(blob, expected = version) {
  assertSessionVersion(expected)
  const url = URL.createObjectURL(blob)
  objectUrls.add(url)
  return url
}

export function revokeSessionObjectUrl(url) {
  URL.revokeObjectURL(url)
  objectUrls.delete(url)
}

export function clearLegacyWorkflows() {
  // Earlier versions persisted client applications in this tab.
  try { window.sessionStorage.removeItem('ojpc.submission.sessions') }
  catch { /* A browser that blocks storage must still be able to sign out. */ }
}

export function clearSessionData() {
  version += 1
  objectUrls.forEach((url) => URL.revokeObjectURL(url))
  objectUrls.clear()
  clearLegacyWorkflows()
}
