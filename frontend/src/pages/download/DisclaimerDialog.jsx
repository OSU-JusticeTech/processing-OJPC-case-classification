import { useEffect, useRef, useState } from 'react'
import '../upload/SaveDialog.css'
import './DisclaimerDialog.css'

// Disclaimer text from the law student team.
const DISCLAIMER_INTRO = [
  'This feature uses information entered or collected through the Tool to fill in draft court forms for record sealing and expungement. Information carried into a form may be missing, inaccurate, or outdated. All completed forms require independent attorney review before filing.',
]

const DISCLAIMER_DUTIES = [
  'All users must protect client information and flag missing, inconsistent, or inaccurate entries for review.',
  'Non-attorney users must prepare forms under attorney supervision and refer questions about what to disclose, which forms to use, or whether to file to their supervising attorney.',
  'Reviewing attorneys must verify material information against the relevant records, confirm that the forms and filing requirements are current for the court, and review the completed forms and any required attachments for accuracy and completeness before filing.',
]

const DISCLAIMER_CONFIRM =
  'I understand that this feature prepares draft forms and that independent attorney review is required before filing.'

// Shown when the reviewer clicks Sign. "Confirm and sign" stays disabled until the reviewer
// checks the statement. Escape and clicking outside the dialog count as cancel.
export default function DisclaimerDialog({ onConfirm, onCancel }) {
  const [understood, setUnderstood] = useState(false)
  const dialogRef = useRef(null)
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel

  useEffect(() => {
    dialogRef.current?.querySelector('input')?.focus()
    function handleKeyDown(event) {
      if (event.key === 'Escape') cancelRef.current()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <div className="save-dialog-backdrop" onClick={onCancel}>
      <div
        ref={dialogRef}
        className="save-dialog disclaimer-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="disclaimer-dialog-title"
        aria-describedby="disclaimer-dialog-message"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="disclaimer-dialog-title" className="save-dialog-title">Disclaimer</h2>
        <div id="disclaimer-dialog-message" className="disclaimer-dialog-body">
          {DISCLAIMER_INTRO.map((text) => <p key={text}>{text}</p>)}
          <ul>
            {DISCLAIMER_DUTIES.map((text) => <li key={text}>{text}</li>)}
          </ul>
        </div>
        <label className="disclaimer-dialog-confirm">
          <input
            type="checkbox"
            checked={understood}
            onChange={(event) => setUnderstood(event.target.checked)}
          />
          {DISCLAIMER_CONFIRM}
        </label>
        <div className="save-dialog-actions">
          <button type="button" className="save-dialog-button save-dialog-button--plain" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="save-dialog-button save-dialog-button--primary"
            disabled={!understood}
            onClick={onConfirm}
          >
            Confirm and sign
          </button>
        </div>
      </div>
    </div>
  )
}
