import { formatCharges, formatDate } from '../upload/ExtractedInfo.jsx'
import { cleanLines, maskSsn } from '../client-info/clientInfo.js'
import FieldLabel from './FieldLabel.jsx'

// Values match the backend ResultType enum, labels match the Common Pleas form
const RESULTS = [
  { value: 'CONVICTION', label: 'Conviction' },
  { value: 'NOT_GUILTY_DISMISSAL', label: 'Not guilty / Dismissal' },
  { value: 'BAIL_FORFEITURE', label: 'Bail forfeiture' },
]

// Values match the backend PrimaryReason enum. The form allows more than one.
const REASONS = [
  { value: 'EMPLOYMENT', label: 'Employment' },
  { value: 'HOUSING', label: 'Housing' },
  { value: 'EDUCATION', label: 'Education' },
  { value: 'OTHER', label: 'Other' },
]

// Prefills the form from the extracted spreadsheet case.
// The spreadsheet has no bail forfeiture column, so the result comes from which table the case was in.
export function commonPleasFormFromCase(c) {
  return {
    caseNumber: c.caseNumber ?? '',
    action: c.action ?? '',
    resultType: c.category === 'CONVICTION' ? 'CONVICTION' : 'NOT_GUILTY_DISMISSAL',
    resultDate: c.resultDate ?? '',
    charges: formatCharges(c.charges, c.degrees),
    reasons: [],
    otherReason: '',
  }
}

// Client info as it will print on this form: personal details, then the address.
// Each line is [label, value, shown when empty, hint]; no third item means a blank is missing.
export function commonPleasClientFields(client) {
  const { address, employment } = client
  return [
    ['Full name', client.fullName],
    ['Aliases and name changes since age 18', cleanLines(client.aliases).join('; '), 'None'],
    ['Date of birth', client.dateOfBirth && formatDate(client.dateOfBirth)],
    ['Social Security number', maskSsn(client.ssn)],
    ['Phone', client.phoneNumber],
    ['Email', client.email],
    ['Address', address?.street],
    ['City', address?.city],
    ['State', address?.state],
    ['Zip code', address?.zipCode],
    [
      'New address (if moving before the court hearing)',
      address?.movingBeforeHearing && address.futureAddressNote,
      '—',
      'The full new address, including city, state and zip code.',
    ],
    ['Cities lived in since age 18', cleanLines(client.residentialHistory).join('; ')],
    ['Employer name or source of income (if unemployed)', employment?.currentEmployer || employment?.incomeSourcesIfUnemployed],
  ]
}

const blank = (value) => !value?.trim()

// How each missing field is named in the tab's hover hint
export const COMMON_PLEAS_FIELD_LABELS = {
  caseNumber: 'Case number',
  action: 'Application for',
  reasons: 'Reasons',
  otherReason: 'Other reason',
  resultType: 'Result',
  resultDate: 'Date of result',
  charges: 'Charges',
}

// Fields with no value; they never block downloads. The explanation counts only when Other is checked.
export function commonPleasMissing(form) {
  const reasons = form.reasons ?? []
  return [
    blank(form.caseNumber) && 'caseNumber',
    blank(form.action) && 'action',
    reasons.length === 0 && 'reasons',
    reasons.includes('OTHER') && blank(form.otherReason) && 'otherReason',
    blank(form.resultType) && 'resultType',
    blank(form.resultDate) && 'resultDate',
    blank(form.charges) && 'charges',
  ].filter(Boolean)
}

export default function CommonPleasForm({ form, onChange }) {
  const missing = new Set(commonPleasMissing(form))
  const status = (field) => (missing.has(field) ? 'field-missing' : undefined)

  function toggleReason(reason) {
    const reasons = form.reasons.includes(reason)
      ? form.reasons.filter((r) => r !== reason)
      : [...form.reasons, reason]
    onChange({ reasons })
  }

  return (
    <div className="application-form">
      <div className="client-info">
        <div className={status('caseNumber')}>
          <p className="field-label">
            <FieldLabel htmlFor="cp-case-number" missing={missing.has('caseNumber')}>Case number</FieldLabel>
          </p>
          <input
            id="cp-case-number"
            value={form.caseNumber}
            onChange={(e) => onChange({ caseNumber: e.target.value })}
          />
        </div>
      </div>

      <fieldset className={status('action')}>
        <legend className="field-label">
          <FieldLabel as="span" missing={missing.has('action')}>Application for</FieldLabel>
        </legend>
        <label>
          <input
            type="radio"
            name="cp-action"
            checked={form.action === 'SEAL'}
            onChange={() => onChange({ action: 'SEAL' })}
          />
          Sealing
        </label>
        <label>
          <input
            type="radio"
            name="cp-action"
            checked={form.action === 'EXPUNGE'}
            onChange={() => onChange({ action: 'EXPUNGE' })}
          />
          Expungement
        </label>
      </fieldset>

      <fieldset className={['inline-options', status('reasons')].filter(Boolean).join(' ')}>
        <legend className="field-label">
          <FieldLabel as="span" missing={missing.has('reasons')}>
            Reasons for requesting this sealing/expungement
          </FieldLabel>
        </legend>
        {REASONS.map((reason) => (
          <label key={reason.value}>
            <input
              type="checkbox"
              checked={form.reasons.includes(reason.value)}
              onChange={() => toggleReason(reason.value)}
            />
            {reason.label}
          </label>
        ))}
      </fieldset>

      {form.reasons.includes('OTHER') && (
        <div className={status('otherReason')}>
          <p className="field-label">
            <FieldLabel htmlFor="cp-other-reason" missing={missing.has('otherReason')}>Other reason</FieldLabel>
          </p>
          <input
            id="cp-other-reason"
            value={form.otherReason}
            onChange={(e) => onChange({ otherReason: e.target.value })}
          />
        </div>
      )}

      <fieldset className={status('resultType')}>
        <legend className="field-label">
          <FieldLabel as="span" missing={missing.has('resultType')}>Result</FieldLabel>
        </legend>
        {RESULTS.map((result) => (
          <label key={result.value}>
            <input
              type="radio"
              name="cp-result"
              checked={form.resultType === result.value}
              onChange={() => onChange({ resultType: result.value })}
            />
            {result.label}
          </label>
        ))}
      </fieldset>

      <div className="form-stack">
        <div className={status('resultDate')}>
          <p className="field-label">
            <FieldLabel htmlFor="cp-result-date" missing={missing.has('resultDate')}>Date of result</FieldLabel>
          </p>
          <input
            id="cp-result-date"
            type="date"
            value={form.resultDate}
            onChange={(e) => onChange({ resultDate: e.target.value })}
          />
        </div>
        <div className={status('charges')}>
          <p className="field-label">
            <FieldLabel htmlFor="cp-charges" missing={missing.has('charges')}>Charges</FieldLabel>
          </p>
          <input
            id="cp-charges"
            value={form.charges}
            onChange={(e) => onChange({ charges: e.target.value })}
          />
        </div>
      </div>
    </div>
  )
}
