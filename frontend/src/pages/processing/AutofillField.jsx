import { CONFIRMED, DIFFERS, EDITED, UNCHECKED } from './autofill.js'

/**
 * A form field that may have been filled from a court document.
 *
 * With no fill it renders the field untouched. The wrapper is always there,
 * so a fill arriving while someone is typing does not remount the input and
 * drop their focus.
 */
export default function AutofillField({
  fieldKey,
  autofill,
  wide = false,
  children,
}) {
  const fill = autofill.fills[fieldKey]
  const classes = ['autofill']
  if (wide) classes.push('stack-field--wide')
  if (fill) classes.push(`autofill--${fill.status}`)
  if (fill && autofill.activeKey === fieldKey) classes.push('autofill--active')

  return (
    <div className={classes.join(' ')} data-autofill={fieldKey}>
      {/* Clicking the highlighted value shows its source. The buttons below
          do the same from the keyboard. */}
      <div
        onClick={
          fill?.status === UNCHECKED
            ? () => autofill.showSource(fieldKey, fill)
            : undefined
        }
      >
        {children}
      </div>
      {fill && <FillNote fieldKey={fieldKey} fill={fill} autofill={autofill} />}
    </div>
  )
}

function sourceName(source) {
  if (source.history) return `the case history, ${source.history.date}`
  return `${source.document_type || 'Court document'}, page ${source.page}`
}

function FillNote({ fieldKey, fill, autofill }) {
  const { showSource, confirm, choose } = autofill
  const offers = fill.status === DIFFERS ? [fill, ...fill.others] : fill.others

  return (
    <div className="autofill-note">
      {fill.status !== DIFFERS && (
        <p>
          <span>
            {fill.status === UNCHECKED && 'Autofilled from '}
            {fill.status === CONFIRMED && 'Confirmed from '}
            {fill.status === EDITED && 'Edited. The document was '}
          </span>
          <button
            type="button"
            className="link-button"
            aria-label={`Show source for ${fill.label}`}
            onClick={() => showSource(fieldKey, fill)}
          >
            {sourceName(fill.source)}
          </button>
          {fill.status === UNCHECKED && (
            <button
              type="button"
              className="autofill-confirm"
              aria-label={`Confirm ${fill.label}`}
              onClick={() => confirm(fieldKey)}
            >
              Confirm
            </button>
          )}
        </p>
      )}
      {(fill.status === DIFFERS || fill.status === UNCHECKED) &&
        offers.map((offer) => (
          <p key={String(offer.value)} className="autofill-offer">
            <span>
              {fill.status === DIFFERS ? 'A document says ' : 'Another document says '}
              <strong>{offer.value}</strong>:{' '}
            </span>
            <button
              type="button"
              className="link-button"
              aria-label={`Show where ${fill.label} is ${offer.value}`}
              onClick={() => showSource(fieldKey, offer)}
            >
              {sourceName(offer.source)}
            </button>
            <button
              type="button"
              className="autofill-confirm"
              aria-label={`Use ${offer.value} for ${fill.label}`}
              onClick={() => choose(fieldKey, offer)}
            >
              Use this
            </button>
          </p>
        ))}
    </div>
  )
}
