import { formatCharges, formatDate } from '../upload/ExtractedInfo.jsx'
import { cleanLines, maskSsn } from '../client-info/clientInfo.js'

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
    judgeName: c.judgeName ?? '',
    action: c.action ?? '',
    resultType: c.category === 'CONVICTION' ? 'CONVICTION' : 'NOT_GUILTY_DISMISSAL',
    resultDate: c.resultDate ?? '',
    charges: formatCharges(c.charges, c.degrees),
    reasons: [],
    otherReason: '',
  }
}

// Client info as it will print on this form, in the form's order and wording.
// Each line is [label, value, shown when empty]; no third item means the line is required.
export function commonPleasClientFields(client) {
  const { address, employment } = client
  const aliases = cleanLines(client.aliases)
  return [
    ['Full Name', client.fullName],
    ['Alias/Maiden Name/Name changes (since the age of 18)', aliases.join('; '), 'None'],
    ['Address', address?.street],
    ['City', address?.city],
    ['State', address?.state],
    ['Zip', address?.zipCode],
    ['If moving before hearing date, please note new address', address?.movingBeforeHearing && address.futureAddressNote, '—'],
    ['Date of Birth', client.dateOfBirth && formatDate(client.dateOfBirth)],
    ['Social Security #', maskSsn(client.ssn)],
    ['Phone #', client.phoneNumber],
    ['Email Address', client.email],
    [
      'List any/all cities in which you have lived since the age of 18 (including locations of colleges, schools, military assignments, employment locations, etc.)',
      cleanLines(client.residentialHistory).join('; '),
    ],
    // The form has one field for the employer, or income sources if not employed
    [
      'Current Place of Employment / If not employed, current source(s) of income',
      employment?.currentEmployer || employment?.incomeSourcesIfUnemployed,
    ],
  ]
}

// Every field is required, plus at least one reason, and the explanation when Other is checked
export function isCommonPleasFormComplete(form) {
  const { reasons, otherReason, ...fields } = form
  return (
    Object.values(fields).every((value) => value.trim() !== '') &&
    reasons.length > 0 &&
    (!reasons.includes('OTHER') || otherReason.trim() !== '')
  )
}

export default function CommonPleasForm({ form, onChange }) {
  function toggleReason(reason) {
    const reasons = form.reasons.includes(reason)
      ? form.reasons.filter((r) => r !== reason)
      : [...form.reasons, reason]
    onChange({ reasons })
  }

  return (
    <div className="application-form">
      <div className="client-info">
        <div>
          <p className="field-label">
            <label htmlFor="cp-case-number">Case number</label>
          </p>
          <input
            id="cp-case-number"
            value={form.caseNumber}
            onChange={(e) => onChange({ caseNumber: e.target.value })}
          />
        </div>
        <div>
          <p className="field-label">
            <label htmlFor="cp-judge">Judge</label>
          </p>
          <input
            id="cp-judge"
            value={form.judgeName}
            onChange={(e) => onChange({ judgeName: e.target.value })}
          />
        </div>
      </div>

      <fieldset>
        <legend className="field-label">Application for</legend>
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

      <fieldset className="inline-options">
        <legend className="field-label">Reasons for requesting this sealing/expungement</legend>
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
        <div>
          <p className="field-label">
            <label htmlFor="cp-other-reason">Other reason</label>
          </p>
          <input
            id="cp-other-reason"
            value={form.otherReason}
            onChange={(e) => onChange({ otherReason: e.target.value })}
          />
        </div>
      )}

      <fieldset>
        <legend className="field-label">Result</legend>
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

      <div className="client-info">
        <div>
          <p className="field-label">
            <label htmlFor="cp-result-date">Date of result</label>
          </p>
          <input
            id="cp-result-date"
            type="date"
            value={form.resultDate}
            onChange={(e) => onChange({ resultDate: e.target.value })}
          />
        </div>
        <div>
          <p className="field-label">
            <label htmlFor="cp-charges">Charges</label>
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
