import { useState } from 'react'

const STATUS_LABEL = {
  open: 'Waiting for review',
  accepted: 'Accepted, waiting for the corrected rule',
  rejected: 'Declined',
  live: 'Corrected rule in use',
}

const DECISION_LABEL = { accept: 'Accepted', reject: 'Declined' }

/** The server stores UTC without saying so. */
function when(value) {
  const date = new Date(`${String(value).replace(' ', 'T')}Z`)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
}

/** Asks for one rule to be checked. Sits next to the rule it is about. */
export function RequestChange({ label, busy, onSubmit }) {
  const [open, setOpen] = useState(false)
  const [description, setDescription] = useState('')

  if (!open) {
    return (
      <button
        type="button"
        className="link-button"
        aria-label={`Request a change to ${label}`}
        onClick={() => setOpen(true)}
      >
        Request a change
      </button>
    )
  }

  function close() {
    setOpen(false)
    setDescription('')
  }

  return (
    <form
      className="laws-request-form"
      aria-label={`Request a change to ${label}`}
      onSubmit={async (event) => {
        event.preventDefault()
        if (await onSubmit(description.trim())) close()
      }}
    >
      <label className="laws-field laws-field--wide">
        <span className="field-label">What looks wrong with this rule?</span>
        <textarea
          rows={3}
          maxLength={2000}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="e.g. HB 96 shortened this period to 6 months"
        />
      </label>
      <p className="hint">
        Sending this puts every result that uses the rule on hold, for
        everyone, until it is reviewed. Do not include client names or case
        details.
      </p>
      <div className="laws-actions">
        <button
          type="submit"
          className="button-primary"
          disabled={busy || description.trim().length < 3}
        >
          Send request
        </button>
        <button type="button" className="button-secondary" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** Every request, and the review for the people whose role allows it. */
export default function RuleRequests({ requests, busy, onReview }) {
  const holding = requests.filter((request) => request.holding)
  const closed = requests.filter((request) => !request.holding)
  const item = (request) => (
    <Request key={request.id} request={request} busy={busy} onReview={onReview} />
  )

  return (
    <section className="card" aria-labelledby="rule-requests-heading">
      <h2 id="rule-requests-heading" className="card-title">
        Rule change requests
      </h2>
      <p className="hint">
        Anyone can ask for a rule to be checked, from the waiting period or the
        offence it is about. Results that use the rule are then on hold for
        everyone. The hold lifts when a reviewer declines the request or, if
        they accept it, when the corrected rule is in use.
      </p>
      {holding.length === 0 ? (
        <p className="hint">No rule is under review.</p>
      ) : (
        <ul className="laws-requests">{holding.map(item)}</ul>
      )}
      {closed.length > 0 && (
        <details className="laws-notes">
          <summary>Closed requests ({closed.length})</summary>
          <ul className="laws-requests">{closed.map(item)}</ul>
        </details>
      )}
    </section>
  )
}

function Request({ request, busy, onReview }) {
  const [note, setNote] = useState('')
  const accepted = request.status === 'accepted'

  async function decide(decision) {
    if (await onReview(request, { decision, note: note.trim() })) setNote('')
  }

  const canSend = !busy && note.trim().length >= 3

  return (
    <li className="laws-request">
      <h3 className="laws-period-title">{request.rule}</h3>
      <p className="laws-request-status">
        {STATUS_LABEL[request.status] ?? request.status}
      </p>
      <p className="laws-request-text">{request.description}</p>
      <p className="hint">
        Requested by {request.requested_by} on {when(request.requested_at)},
        about ruleset {request.ruleset_version}
      </p>
      {request.reviews.map((review) => (
        <p className="laws-request-text" key={review.reviewed_at + review.decision}>
          {DECISION_LABEL[review.decision] ?? review.decision}: {review.note}
          <span className="hint">
            {' '}
            {review.reviewed_by}, {when(review.reviewed_at)}
          </span>
        </p>
      ))}
      {request.can_review ? (
        <div className="laws-request-form">
          {accepted && (
            <p className="hint">
              Correct the rule in a draft and publish it to lift this hold.
              Declining now lifts it without a correction.
            </p>
          )}
          <label className="laws-field laws-field--wide">
            <span className="field-label">Reason for your decision</span>
            <textarea
              rows={2}
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="laws-actions">
            {!accepted && (
              <button
                type="button"
                className="button-primary"
                disabled={!canSend}
                onClick={() => decide('accept')}
              >
                Accept, the rule is wrong
              </button>
            )}
            <button
              type="button"
              className="button-secondary"
              disabled={!canSend}
              onClick={() => decide('reject')}
            >
              Decline, the rule is right
            </button>
          </div>
        </div>
      ) : (
        request.holding && request.own && (
          <p className="hint">
            You made this request, so somebody else has to review it.
          </p>
        )
      )}
    </li>
  )
}
