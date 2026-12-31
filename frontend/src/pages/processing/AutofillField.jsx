import { CONFIRMED, DIFFERS, EDITED, UNCHECKED, agrees } from './autofill.js'

/**
 * A form field that may have been filled from a court document.
 *
 * With no fill it renders the field untouched. The wrapper is always there,
 * so a fill arriving while someone is typing does not remount the input and
 * drop their focus.
 */
export default function AutofillField({ fieldKey, autofill, children }) {
  const fill = autofill.fills[fieldKey]
  const active = Boolean(fill) && autofill.shown?.key === fieldKey
  const classes = ['autofill']
  if (fill) classes.push('autofill--sourced', `autofill--${fill.status}`)
  if (active) classes.push('autofill--active')

  function open() {
    // A second click inside the field is for editing; keep the reviewer's
    // place in its sources.
    if (!active) autofill.showSource(fieldKey)
  }

  return (
    <div className={classes.join(' ')} data-autofill={fieldKey}>
      {/* Tabbing into the field does what clicking it does. */}
      <div
        onClick={fill ? open : undefined}
        onKeyUp={fill ? (e) => e.key === 'Tab' && open() : undefined}
      >
        {children}
      </div>
      {fill && (
        <FillAction
          fieldKey={fieldKey}
          fill={fill}
          offer={fill.offers[active ? autofill.shown.index : 0]}
          active={active}
          autofill={autofill}
        />
      )}
    </div>
  )
}

/** Confirm or Use this, for the source on screen, or the first if none is. */
function FillAction({ fieldKey, fill, offer, active, autofill }) {
  const same = agrees(fill, offer)
  const disagree = fill.offers.some((o) => !agrees(fill, o))
  const canUse = !same && (active || fill.status === DIFFERS)

  return (
    <div className="autofill-action">
      {fill.status === UNCHECKED && same && (
        <button
          type="button"
          className="autofill-button"
          aria-label={`Confirm ${fill.label}`}
          onClick={() => autofill.confirm(fieldKey)}
        >
          Confirm
        </button>
      )}
      {canUse && (
        <button
          type="button"
          className="autofill-button"
          aria-label={`Use ${offer.value} for ${fill.label}`}
          onClick={() => autofill.use(fieldKey, offer.value)}
        >
          Use this
        </button>
      )}
      <span>
        {canUse && `Document says ${offer.value}`}
        {!canUse && fill.status === UNCHECKED && disagree && 'Documents disagree'}
        {!canUse && fill.status === CONFIRMED && 'Confirmed'}
        {!canUse && fill.status === EDITED && 'Edited'}
      </span>
    </div>
  )
}
