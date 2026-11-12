/**
 * Session-level cache for court documents opened during Case Search.
 * Avoids re-fetching large scanned PDFs when a clerk reopens a document.
 */

const cache = new Map()

export function getCachedDocumentUrl(docId) {
  return cache.get(docId)?.url || null
}

export function putCachedDocument(docId, blob, contentType) {
  const existing = cache.get(docId)
  if (existing?.url) {
    URL.revokeObjectURL(existing.url)
  }
  const url = URL.createObjectURL(blob)
  cache.set(docId, { url, contentType: contentType || blob.type, blob })
  return url
}

export function clearDocumentCache() {
  for (const entry of cache.values()) {
    if (entry.url) URL.revokeObjectURL(entry.url)
  }
  cache.clear()
}
