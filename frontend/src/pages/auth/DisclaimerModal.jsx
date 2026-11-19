import { useState } from 'react'

export default function DisclaimerModal({ onAgree }) {
  const [accepted, setAccepted] = useState(false)

  return (
    <div className="disclaimer-backdrop" role="presentation">
      <div
        className="disclaimer-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="disclaimer-title"
      >
        <h2 id="disclaimer-title">Disclaimer</h2>
        <p>
          This tool is intended to assist authorized OJPC users with record sealing
          and expungement work. It is designed to assist, not replace, independent
          attorney review and professional judgment. Attorneys remain responsible
          for their professional obligations under the Ohio Rules of Professional
          Conduct.
        </p>
        <ul>
          <li>
            All users must protect client information and flag missing, inconsistent,
            or inaccurate information for review
          </li>
          <li>
            Nonlawyer users must use the tool under attorney supervision and refer
            questions about eligibility, legal advice, and filing to their
            supervising attorney
          </li>
          <li>
            Reviewing attorneys must independently verify material information and
            tool-generated work, confirm current law, and exercise professional
            judgment before determining eligibility, advising a client, or filing
            documents
          </li>
        </ul>
        <p className="disclaimer-warning">
          Do not rely on the tool’s output without independent attorney review.
        </p>
        <label className="disclaimer-check">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
          />
          <span>I understand this disclaimer and agree to the Terms of Use.</span>
        </label>
        <button type="button" disabled={!accepted} onClick={onAgree}>
          Continue
        </button>
      </div>
    </div>
  )
}
