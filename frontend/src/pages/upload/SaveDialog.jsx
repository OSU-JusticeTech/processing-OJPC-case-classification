import { useEffect, useRef } from 'react'
import './SaveDialog.css'

// Asks how to save the application: before leaving a draft, or before replacing a
// saved application's spreadsheet. Escape and clicking
// outside the dialog both count as onCancel.
export default function SaveDialog({ title, message, choices, onCancel }) {
  const dialogRef = useRef(null)
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel

  useEffect(() => {
    dialogRef.current?.querySelector('button')?.focus()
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
        className="save-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-dialog-title"
        aria-describedby="save-dialog-message"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="save-dialog-title" className="save-dialog-title">{title}</h2>
        <p id="save-dialog-message" className="save-dialog-message">{message}</p>
        <div className="save-dialog-actions">
          {choices.map((choice) => (
            <button
              key={choice.label}
              type="button"
              className={`save-dialog-button save-dialog-button--${choice.variant ?? 'secondary'}`}
              onClick={choice.onClick}
            >
              {choice.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
