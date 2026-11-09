import { formatCharges, formatDate } from '../upload/ExtractedInfo.jsx'
import { cleanLines, maskSsn } from '../client-info/clientInfo.js'

// Values match the backend ApplicationType enum, labels match the Municipal Court form
const APPLICATION_TYPES = [
  {
    value: 'EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE',
    label: 'Expunge a record of conviction or bail forfeiture (R.C. 2953.32)',
  },
  {
    value: 'SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE',
    label: 'Seal a record of conviction or bail forfeiture (R.C. 2953.32)',
  },
  {
    value: 'EXPUNGE_RECORD_OF_NON_CONVICTION',
    label: 'Expunge a record of non-conviction (dismissal/acquittal) (R.C. 2953.33)',
  },
  {
    value: 'SEAL_RECORD_OF_NON_CONVICTION',
    label: 'Seal a record of non-conviction (dismissal/acquittal) (R.C. 2953.33)',
  },
]

// Prefills the form from the extracted spreadsheet case
export function municipalFormFromCase(c) {
  const record =
    c.category === 'CONVICTION' ? 'RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE' : 'RECORD_OF_NON_CONVICTION'
  return {
    caseNumber: c.caseNumber ?? '',
    judgeName: c.judgeName ?? '',
    applicationType: c.action ? `${c.action}_${record}` : '',
    resultDate: c.resultDate ?? '',
    charges: formatCharges(c.charges, c.degrees),
  }
}

// Client info as it will print on this form, in the form's order and wording.
// Each line is [label, value, shown when empty]; no third item means the line is required.
export function municipalClientFields(client) {
  const { address, employment } = client
  const aliases = cleanLines(client.aliases)
  const street = address?.street
  return [
    ['Defendant name (case caption)', client.fullName],
    // The form has one field for both the current address and a new one if moving
    [
      'Address (if moving before hearing date, please note new address)',
      street && (address.movingBeforeHearing && address.futureAddressNote
        ? `${street} (moving to: ${address.futureAddressNote})` : street),
    ],
    ['City', address?.city],
    ['State', address?.state],
    ['Zip', address?.zipCode],
    ['Phone', client.phoneNumber],
    ['DOB', client.dateOfBirth && formatDate(client.dateOfBirth)],
    ['Social security number', maskSsn(client.ssn)],
    // The form has two lines for aliases
    ['Aliases, maiden name, and/or legal name changes since age 18 (line 1)', aliases[0], 'None'],
    ['Aliases, maiden name, and/or legal name changes since age 18 (line 2)', aliases.slice(1).join('; '), '—'],
    [
      'Cities lived in since age 18 (including colleges, schools, military assignments, employment locations, etc.)',
      cleanLines(client.residentialHistory).join('; '),
    ],
    // Employer or income sources, whichever applies
    ['Current place of employment', employment?.currentEmployer, employment?.incomeSourcesIfUnemployed && '—'],
    [
      'If not employed, current source(s) of income',
      employment?.incomeSourcesIfUnemployed,
      employment?.currentEmployer && '—',
    ],
  ]
}

// Every field on the form is required
export function isMunicipalFormComplete(form) {
  return Object.values(form).every((value) => value.trim() !== '')
}

export default function MunicipalForm({ form, onChange }) {
  const nonConviction = form.applicationType.endsWith('NON_CONVICTION')

  return (
    <div className="application-form">
      <div className="client-info">
        <div>
          <p className="field-label">
            <label htmlFor="muni-case-number">Case number</label>
          </p>
          <input
            id="muni-case-number"
            value={form.caseNumber}
            onChange={(e) => onChange({ caseNumber: e.target.value })}
          />
        </div>
        <div>
          <p className="field-label">
            <label htmlFor="muni-judge">Judge</label>
          </p>
          <input
            id="muni-judge"
            value={form.judgeName}
            onChange={(e) => onChange({ judgeName: e.target.value })}
          />
        </div>
      </div>

      <fieldset>
        <legend className="field-label">Application type</legend>
        {APPLICATION_TYPES.map((type) => (
          <label key={type.value}>
            <input
              type="radio"
              name="muni-application-type"
              value={type.value}
              checked={form.applicationType === type.value}
              onChange={() => onChange({ applicationType: type.value })}
            />
            {type.label}
          </label>
        ))}
      </fieldset>

      <div className="client-info">
        <div>
          <p className="field-label">
            <label htmlFor="muni-result-date">
              {nonConviction ? 'Date of dismissal/acquittal' : 'Date of conviction'}
            </label>
          </p>
          <input
            id="muni-result-date"
            type="date"
            value={form.resultDate}
            onChange={(e) => onChange({ resultDate: e.target.value })}
          />
        </div>
        <div>
          <p className="field-label">
            <label htmlFor="muni-charges">Charges</label>
          </p>
          <input
            id="muni-charges"
            value={form.charges}
            onChange={(e) => onChange({ charges: e.target.value })}
          />
        </div>
      </div>
    </div>
  )
}
