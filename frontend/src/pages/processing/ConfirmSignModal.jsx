import { useEffect, useRef, useState } from 'react'

export default function ConfirmSignModal({ open, onCancel, onSigned }) {
  const [acknowledged, setAcknowledged] = useState(false)
  const [signing, setSigning] = useState(false)
  const [signatureName, setSignatureName] = useState('')
  const canvasRef = useRef(null)
  const drawing = useRef(false)

  useEffect(() => {
    if (!open) {
      setAcknowledged(false)
      setSigning(false)
      setSignatureName('')
    }
  }, [open])

  useEffect(() => {
    if (!signing || !canvasRef.current) return
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = '#1f2333'
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
  }, [signing])

  if (!open) return null

  function pointerPos(e) {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    const event = e.touches?.[0] || e
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    }
  }

  function startDraw(e) {
    e.preventDefault()
    drawing.current = true
    const ctx = canvasRef.current.getContext('2d')
    const { x, y } = pointerPos(e)
    ctx.beginPath()
    ctx.moveTo(x, y)
  }

  function moveDraw(e) {
    if (!drawing.current) return
    e.preventDefault()
    const ctx = canvasRef.current.getContext('2d')
    const { x, y } = pointerPos(e)
    ctx.lineTo(x, y)
    ctx.stroke()
  }

  function endDraw() {
    drawing.current = false
  }

  function clearPad() {
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }

  function finishSign() {
    const name = signatureName.trim()
    if (!name) return
    onSigned({
      signedBy: name,
      signedAt: new Date().toISOString(),
      signatureDataUrl: canvasRef.current?.toDataURL?.('image/png') || null,
    })
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-title" className="card-title">
          Confirm validation
        </h2>

        {!signing ? (
          <>
            <p className="hint">
              Confirm that you have reviewed the case information against the
              court documents and that the information entered is correct to the
              best of your knowledge.
            </p>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
              />
              <span>
                I acknowledge that I have reviewed this information and confirm
                it is accurate to the best of my knowledge.
              </span>
            </label>
            <div className="action-row modal-actions">
              <button type="button" className="button-secondary" onClick={onCancel}>
                Cancel
              </button>
              <button
                type="button"
                className="button-primary"
                disabled={!acknowledged}
                onClick={() => setSigning(true)}
              >
                Sign
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="hint">
              Prototype digital signature — for demonstration only, not a
              legally binding e-signature.
            </p>
            <label className="field-label" htmlFor="signer-name">
              Type your name
            </label>
            <input
              id="signer-name"
              className="text-input"
              value={signatureName}
              onChange={(e) => setSignatureName(e.target.value)}
              placeholder="Full name"
            />
            <p className="field-label" style={{ marginTop: 16 }}>
              Draw signature
            </p>
            <canvas
              ref={canvasRef}
              className="signature-pad"
              width={480}
              height={160}
              onMouseDown={startDraw}
              onMouseMove={moveDraw}
              onMouseUp={endDraw}
              onMouseLeave={endDraw}
              onTouchStart={startDraw}
              onTouchMove={moveDraw}
              onTouchEnd={endDraw}
            />
            <div className="action-row modal-actions">
              <button type="button" className="button-secondary" onClick={clearPad}>
                Clear pad
              </button>
              <button type="button" className="button-secondary" onClick={onCancel}>
                Cancel
              </button>
              <button
                type="button"
                className="button-primary"
                disabled={!signatureName.trim()}
                onClick={finishSign}
              >
                Complete signature
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
