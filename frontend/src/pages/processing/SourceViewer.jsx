import { useEffect, useRef, useState } from 'react'
import { fetchCourtDocumentPage } from '../../api/processing.js'

/** Where a value came from: a page of a document, or a case history row. */
export default function SourceViewer({ source }) {
  return source.history ? (
    <HistorySource source={source} />
  ) : (
    <PageSource source={source} />
  )
}

function HistorySource({ source }) {
  const { date, text } = source.history
  const at = source.quote === date ? -1 : text.indexOf(source.quote)
  return (
    <div className="source-viewer source-history">
      <h2 className="card-title">Clerk&rsquo;s case history</h2>
      <p>{source.quote === date ? <mark>{date}</mark> : date}</p>
      <p className="source-history-text">
        {at < 0 ? (
          text
        ) : (
          <>
            {text.slice(0, at)}
            <mark>{source.quote}</mark>
            {text.slice(at + source.quote.length)}
          </>
        )}
      </p>
    </div>
  )
}

/**
 * A page of a court document with the source of one value highlighted.
 *
 * The page is an image rendered by the API rather than the browser's own PDF
 * viewer, which offers no way to mark a place on a page. It also means a
 * scan and a typed document are highlighted the same way.
 */
function PageSource({ source }) {
  const [page, setPage] = useState(source.page)
  const [url, setUrl] = useState(null)
  const [error, setError] = useState(null)
  const mark = useRef(null)

  useEffect(() => setPage(source.page), [source])

  useEffect(() => {
    let cancelled = false
    let made = null
    setUrl(null)
    setError(null)
    fetchCourtDocumentPage(source.doc_id, page)
      .then((blob) => {
        if (cancelled) return
        made = URL.createObjectURL(blob)
        setUrl(made)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Could not show that page.')
      })
    return () => {
      cancelled = true
      if (made) URL.revokeObjectURL(made)
    }
  }, [source.doc_id, page])

  function reveal() {
    mark.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }

  // Moving between two values on one page does not reload the image.
  useEffect(() => {
    if (url) reveal()
  }, [source, url])

  const boxes = page === source.page ? source.boxes : []

  return (
    <div className="source-viewer">
      <div className="source-pager">
        <button
          type="button"
          className="button-secondary doc-toolbar-btn"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          Previous page
        </button>
        <span>
          Page {page} of {source.page_count}
        </span>
        <button
          type="button"
          className="button-secondary doc-toolbar-btn"
          disabled={page >= source.page_count}
          onClick={() => setPage(page + 1)}
        >
          Next page
        </button>
        {page !== source.page && (
          <button
            type="button"
            className="link-button"
            onClick={() => setPage(source.page)}
          >
            Back to the highlight
          </button>
        )}
      </div>
      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}
      {!url && !error && <p className="hint doc-loading">Loading page…</p>}
      {url && (
        <div className="source-page">
          <img
            src={url}
            alt={`Page ${page} of ${source.document_type || 'court document'}`}
            onLoad={reveal}
          />
          {boxes.map((box, index) => (
            <span
              key={index}
              ref={index === 0 ? mark : undefined}
              className="source-mark"
              data-testid="source-mark"
              style={{
                left: `${box.x0 * 100}%`,
                top: `${box.y0 * 100}%`,
                width: `${(box.x1 - box.x0) * 100}%`,
                height: `${(box.y1 - box.y0) * 100}%`,
              }}
            />
          ))}
        </div>
      )}
    </div>
  )
}
