import { formatCharges, formatDate } from '../upload/ExtractedInfo.jsx'
import { cleanLines, formatFutureAddress, maskSsn } from '../client-info/clientInfo.js'
import FieldLabel from './FieldLabel.jsx'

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
    applicationType: c.action ? `${c.action}_${record}` : '',
    resultDate: c.resultDate ?? '',
    charges: formatCharges(c.charges, c.degrees),
  }
}

// Client info as it will print on this form: personal details, then the address.
// Each line is [label, value, shown when empty, hint]; no third item means a blank is missing.
// The form has one address box, which takes the new address if moving before the hearing.
export function municipalClientFields(client) {
  const { address, employment } = client
  const moving = address?.movingBeforeHearing && formatFutureAddress(address)
  return [
    ['Full name', client.fullName],
    ['Aliases and name changes since age 18', cleanLines(client.aliases).join('; '), 'None'],
    ['Date of birth', client.dateOfBirth && formatDate(client.dateOfBirth)],
    ['Social Security number', maskSsn(client.ssn)],
    ['Phone', client.phoneNumber],
    ['Address', moving || address?.street, undefined, 'New address if moving before the court hearing'],
    ['City', address?.city],
    ['State', address?.state],
    ['Zip code', address?.zipCode],
    ['Cities lived in since age 18', cleanLines(client.residentialHistory).join('; ')],
    ['Employer name or source of income (if unemployed)', employment?.currentEmployer || employment?.incomeSourcesIfUnemployed],
  ]
}

// How each missing field is named in the tab's hover hint
export const MUNICIPAL_FIELD_LABELS = {
  caseNumber: 'Case number',
  applicationType: 'Application type',
  resultDate: 'Date of conviction or dismissal',
  charges: 'Charges',
}

// Fields with no value; they never block downloads
export function municipalMissing(form) {
  return ['caseNumber', 'applicationType', 'resultDate', 'charges'].filter((field) => !form[field]?.trim())
}

export default function MunicipalForm({ form, onChange }) {
  const nonConviction = form.applicationType.endsWith('NON_CONVICTION')
  const missing = new Set(municipalMissing(form))
  const status = (field) => (missing.has(field) ? 'field-missing' : undefined)

  return (
    <div className="application-form">
      <div className="client-info">
        <div className={status('caseNumber')}>
          <p className="field-label">
            <FieldLabel htmlFor="muni-case-number" missing={missing.has('caseNumber')}>Case number</FieldLabel>
          </p>
          <input
            id="muni-case-number"
            value={form.caseNumber}
            onChange={(e) => onChange({ caseNumber: e.target.value })}
          />
        </div>
      </div>

      <fieldset className={status('applicationType')}>
        <legend className="field-label">
          <FieldLabel as="span" missing={missing.has('applicationType')}>Application type</FieldLabel>
        </legend>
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

      <div className="form-stack">
        <div className={status('resultDate')}>
          <p className="field-label">
            <FieldLabel htmlFor="muni-result-date" missing={missing.has('resultDate')}>
              {nonConviction ? 'Date of dismissal/acquittal' : 'Date of conviction'}
            </FieldLabel>
          </p>
          <input
            id="muni-result-date"
            type="date"
            value={form.resultDate}
            onChange={(e) => onChange({ resultDate: e.target.value })}
          />
        </div>
        <div className={status('charges')}>
          <p className="field-label">
            <FieldLabel htmlFor="muni-charges" missing={missing.has('charges')}>Charges</FieldLabel>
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
