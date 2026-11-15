import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import AppNav from '../../shared/AppNav.jsx'
import { useWorkflow } from '../../state/WorkflowContext.jsx'
import {
  formatFutureAddress,
  formatPhoneNumber,
  formatSsn,
  fullNameFromParts,
  maskSsn,
  missingClientInfoFields,
  REASONS,
  US_STATES,
  validateClientInfo,
} from './clientInfo.js'
import './ClientInfoScreen.css'

const FORMAT_WARNING_LABELS = {
  dateOfBirth: 'Date of birth',
  ssn: 'Social Security number',
  phoneNumber: 'Phone number',
  email: 'Email address',
  street: 'Street address',
  city: 'City',
  state: 'State',
  zipCode: 'ZIP code',
  futureStreet: 'New street address',
  futureCity: 'New city',
  futureState: 'New state',
  futureZipCode: 'New ZIP code',
}

export default function ClientInfoScreen() {
  const { workflow, setWorkflow } = useWorkflow()
  const navigate = useNavigate()
  const client = workflow.client
  const [confirmMissingOpen, setConfirmMissingOpen] = useState(false)
  const [ssnRevealed, setSsnRevealed] = useState(false)
  const [ssnEditing, setSsnEditing] = useState(false)

  useEffect(() => {
    if (!client) return undefined
    function warnBeforeLeaving(event) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving)
  }, [client])

  if (!client || workflow.cases.length === 0) {
    return <Navigate to="/upload" replace />
  }

  const errors = validateClientInfo(client)
  const missingFields = missingClientInfoFields(client)
  const formattingWarnings = Object.entries(errors).map(([field, message]) => ({
    field,
    label: FORMAT_WARNING_LABELS[field],
    message,
  }))
  const missingFieldSet = new Set(missingFields.map(({ field }) => field))
  const reasons = client.reasons ?? []
  const errorAttributes = (field) => ({
    'aria-invalid': Boolean(errors[field]),
    'aria-describedby': errors[field] ? `${field}-error` : undefined,
  })

  function updateClient(patch) {
    setWorkflow((current) => ({
      ...current,
      client: { ...current.client, ...patch },
    }))
  }

  function updateName(field, value) {
    setWorkflow((current) => {
      const nextClient = { ...current.client, [field]: value }
      nextClient.fullName = fullNameFromParts(nextClient.firstName, nextClient.lastName)
      return { ...current, client: nextClient }
    })
  }

  function updateAddress(patch) {
    setWorkflow((current) => ({
      ...current,
      client: { ...current.client, address: { ...current.client.address, ...patch } },
    }))
  }

  function updateEmployment(patch) {
    setWorkflow((current) => ({
      ...current,
      client: { ...current.client, employment: { ...current.client.employment, ...patch } },
    }))
  }

  function updateFutureAddress(patch) {
    const futureAddress = { ...client.address.futureAddress, ...patch }
    updateAddress({
      futureAddress,
      futureAddressNote: formatFutureAddress({ ...client.address, futureAddress }),
    })
  }

  function handleContinue(event) {
    event.preventDefault()
    if (missingFields.length > 0) {
      setConfirmMissingOpen(true)
    } else {
      navigate('/applications')
    }
  }

  function continueWithMissingFields() {
    setConfirmMissingOpen(false)
    navigate('/applications')
  }

  const isUnemployed = client.employment.isEmployed === false
  const ssnValue = ssnRevealed || ssnEditing ? client.ssn : maskSsn(client.ssn)

  return (
    <>
      <AppNav />
    <main className="page">
      <p className="breadcrumb">Dashboard / New Case / Client Info</p>
      <h1>Client Information</h1>

      <form className="client-info-form" noValidate onSubmit={handleContinue}>
        <section className="card">
          <h2 className="card-title">Personal Information</h2>
          <div className="client-form-grid">
            <div className="form-field">
              <ClientFieldLabel htmlFor="client-first-name" missing={missingFieldSet.has('firstName')}>First name</ClientFieldLabel>
              <input
                id="client-first-name"
                autoComplete="given-name"
                {...errorAttributes('firstName')}
                value={client.firstName}
                onChange={(event) => updateName('firstName', event.target.value)}
              />
              <FieldFormatWarning field="firstName" errors={errors} />
            </div>
            <div className="form-field">
              <ClientFieldLabel htmlFor="client-last-name" missing={missingFieldSet.has('lastName')}>Last name</ClientFieldLabel>
              <input
                id="client-last-name"
                autoComplete="family-name"
                {...errorAttributes('lastName')}
                value={client.lastName}
                onChange={(event) => updateName('lastName', event.target.value)}
              />
              <FieldFormatWarning field="lastName" errors={errors} />
            </div>
            <div className="form-field">
              <ClientFieldLabel htmlFor="client-dob" missing={missingFieldSet.has('dateOfBirth')}>Date of birth</ClientFieldLabel>
              <input
                id="client-dob"
                type="date"
                autoComplete="bday"
                {...errorAttributes('dateOfBirth')}
                value={client.dateOfBirth}
                onChange={(event) => updateClient({ dateOfBirth: event.target.value })}
              />
              <FieldFormatWarning field="dateOfBirth" errors={errors} />
            </div>
            <div className="form-field">
              <ClientFieldLabel htmlFor="client-ssn" missing={missingFieldSet.has('ssn')}>Social Security number</ClientFieldLabel>
              <div className="ssn-input-group">
                <input
                  id="client-ssn"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  pattern="[0-9]{3}-?[0-9]{2}-?[0-9]{4}"
                  title="Enter 9 digits, with or without hyphens."
                  {...errorAttributes('ssn')}
                  value={ssnValue}
                  onFocus={() => setSsnEditing(true)}
                  onBlur={() => setSsnEditing(false)}
                  onChange={(event) => updateClient({ ssn: formatSsn(event.target.value) })}
                />
                <button
                  type="button"
                  className="ssn-toggle"
                  aria-controls="client-ssn"
                  aria-label={ssnRevealed ? 'Hide SSN' : 'Show SSN'}
                  title={ssnRevealed ? 'Hide SSN' : 'Show SSN'}
                  onClick={() => {
                    setSsnRevealed((revealed) => !revealed)
                    setSsnEditing(false)
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                    <circle cx="12" cy="12" r="3" />
                    {ssnRevealed && <path d="M3 3l18 18" />}
                  </svg>
                </button>
              </div>
              <FieldFormatWarning field="ssn" errors={errors} />
            </div>
            <div className="form-field">
              <ClientFieldLabel htmlFor="client-phone" missing={missingFieldSet.has('phoneNumber')}>Phone number</ClientFieldLabel>
              <input
                id="client-phone"
                type="tel"
                autoComplete="tel"
                {...errorAttributes('phoneNumber')}
                value={client.phoneNumber}
                onChange={(event) => updateClient({ phoneNumber: formatPhoneNumber(event.target.value) })}
              />
              <FieldFormatWarning field="phoneNumber" errors={errors} />
            </div>
            <div className="form-field">
              <ClientFieldLabel htmlFor="client-email" missing={missingFieldSet.has('email')}>Email address</ClientFieldLabel>
              <input
                id="client-email"
                type="email"
                autoComplete="email"
                {...errorAttributes('email')}
                value={client.email}
                onChange={(event) => updateClient({ email: event.target.value })}
              />
              <FieldFormatWarning field="email" errors={errors} />
            </div>
            <div className="form-field form-field--wide">
              <label className="field-label" htmlFor="client-aliases">Aliases and former names</label>
              <textarea
                id="client-aliases"
                rows="2"
                value={client.aliases.join('\n')}
                onChange={(event) => updateClient({ aliases: event.target.value.split('\n') })}
              />
              <p className="field-hint">One name per line. Spreadsheet aliases are prefilled.</p>
            </div>
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">Address</h2>
          <div className="client-form-grid">
            <div className="form-field form-field--wide">
              <ClientFieldLabel htmlFor="address-street" missing={missingFieldSet.has('street')}>Street address</ClientFieldLabel>
              <input
                id="address-street"
                autoComplete="street-address"
                {...errorAttributes('street')}
                value={client.address.street}
                onChange={(event) => updateAddress({ street: event.target.value })}
              />
              <FieldFormatWarning field="street" errors={errors} />
            </div>
            <div className="form-field">
              <ClientFieldLabel htmlFor="address-city" missing={missingFieldSet.has('city')}>City</ClientFieldLabel>
              <input
                id="address-city"
                autoComplete="address-level2"
                {...errorAttributes('city')}
                value={client.address.city}
                onChange={(event) => updateAddress({ city: event.target.value })}
              />
              <FieldFormatWarning field="city" errors={errors} />
            </div>
            <div className="form-field">
              <ClientFieldLabel htmlFor="address-state" missing={missingFieldSet.has('state')}>State</ClientFieldLabel>
              <select
                id="address-state"
                autoComplete="address-level1"
                {...errorAttributes('state')}
                value={client.address.state}
                onChange={(event) => updateAddress({ state: event.target.value })}
              >
                <option value="">Select a state</option>
                {US_STATES.map(([code, name]) => (
                  <option key={code} value={code}>{name}</option>
                ))}
              </select>
              <FieldFormatWarning field="state" errors={errors} />
            </div>
            <div className="form-field">
              <ClientFieldLabel htmlFor="address-zip" missing={missingFieldSet.has('zipCode')}>ZIP code</ClientFieldLabel>
              <input
                id="address-zip"
                autoComplete="postal-code"
                inputMode="numeric"
                {...errorAttributes('zipCode')}
                value={client.address.zipCode}
                onChange={(event) => updateAddress({ zipCode: event.target.value })}
              />
              <FieldFormatWarning field="zipCode" errors={errors} />
            </div>
            <label className="form-check form-field--wide">
              <input
                type="checkbox"
                checked={client.address.movingBeforeHearing}
                onChange={(event) => updateAddress({ movingBeforeHearing: event.target.checked })}
              />
              Moving before the hearing date
            </label>
            {client.address.movingBeforeHearing && (
              <fieldset className="form-field form-field--wide form-fieldset">
                <legend className="field-label">New address before hearing</legend>
                <div className="client-form-grid">
                  <div className="form-field form-field--wide">
                    <ClientFieldLabel htmlFor="future-address-street" missing={missingFieldSet.has('futureStreet')}>Street address</ClientFieldLabel>
                    <input
                      id="future-address-street"
                      autoComplete="street-address"
                      {...errorAttributes('futureStreet')}
                      value={client.address.futureAddress.street}
                      onChange={(event) => updateFutureAddress({ street: event.target.value })}
                    />
                    <FieldFormatWarning field="futureStreet" errors={errors} />
                  </div>
                  <div className="form-field">
                    <ClientFieldLabel htmlFor="future-address-city" missing={missingFieldSet.has('futureCity')}>City</ClientFieldLabel>
                    <input
                      id="future-address-city"
                      autoComplete="address-level2"
                      {...errorAttributes('futureCity')}
                      value={client.address.futureAddress.city}
                      onChange={(event) => updateFutureAddress({ city: event.target.value })}
                    />
                    <FieldFormatWarning field="futureCity" errors={errors} />
                  </div>
                  <div className="form-field">
                    <ClientFieldLabel htmlFor="future-address-state" missing={missingFieldSet.has('futureState')}>State</ClientFieldLabel>
                    <select
                      id="future-address-state"
                      autoComplete="address-level1"
                      {...errorAttributes('futureState')}
                      value={client.address.futureAddress.state}
                      onChange={(event) => updateFutureAddress({ state: event.target.value })}
                    >
                      <option value="">Select a state</option>
                      {US_STATES.map(([code, name]) => (
                        <option key={code} value={code}>{name}</option>
                      ))}
                    </select>
                    <FieldFormatWarning field="futureState" errors={errors} />
                  </div>
                  <div className="form-field">
                    <ClientFieldLabel htmlFor="future-address-zip" missing={missingFieldSet.has('futureZipCode')}>ZIP code</ClientFieldLabel>
                    <input
                      id="future-address-zip"
                      autoComplete="postal-code"
                      inputMode="numeric"
                      {...errorAttributes('futureZipCode')}
                      value={client.address.futureAddress.zipCode}
                      onChange={(event) => updateFutureAddress({ zipCode: event.target.value })}
                    />
                    <FieldFormatWarning field="futureZipCode" errors={errors} />
                  </div>
                </div>
              </fieldset>
            )}
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">Background</h2>
          <div className="client-form-grid">
            <div className="form-field form-field--wide">
              <ClientFieldLabel htmlFor="residential-history" missing={missingFieldSet.has('residentialHistory')}>Cities lived in since age 18</ClientFieldLabel>
              <textarea
                id="residential-history"
                rows="3"
                {...errorAttributes('residentialHistory')}
                value={client.residentialHistory.join('\n')}
                onChange={(event) => updateClient({ residentialHistory: event.target.value.split('\n') })}
              />
              <FieldFormatWarning field="residentialHistory" errors={errors} />
              <p className="field-hint">Include cities for school, military service, and employment. One per line.</p>
            </div>
            <fieldset
              className="form-field form-field--wide form-fieldset"
              aria-invalid={Boolean(errors.isEmployed)}
              aria-describedby={errors.isEmployed ? 'isEmployed-error' : undefined}
            >
              <legend className="field-label">
                Employment status
                <FieldWarning missing={missingFieldSet.has('isEmployed')} />
              </legend>
              <div className="choice-row">
                <label className="form-check">
                  <input
                    type="radio"
                    name="employment-status"
                    checked={client.employment.isEmployed === true}
                    onChange={() => updateEmployment({ isEmployed: true, incomeSourcesIfUnemployed: '' })}
                  />
                  Employed
                </label>
                <label className="form-check">
                  <input
                    type="radio"
                    name="employment-status"
                    checked={isUnemployed}
                    onChange={() => updateEmployment({ isEmployed: false, currentEmployer: '' })}
                  />
                  Unemployed
                </label>
              </div>
              <FieldFormatWarning field="isEmployed" errors={errors} />
            </fieldset>
            {client.employment.isEmployed === true && (
              <div className="form-field form-field--wide">
                <ClientFieldLabel htmlFor="current-employer" missing={missingFieldSet.has('currentEmployer')}>Current employer</ClientFieldLabel>
                <input
                  id="current-employer"
                  autoComplete="organization"
                  {...errorAttributes('currentEmployer')}
                  value={client.employment.currentEmployer}
                  onChange={(event) => updateEmployment({ currentEmployer: event.target.value })}
                />
                <FieldFormatWarning field="currentEmployer" errors={errors} />
              </div>
            )}
            {isUnemployed && (
              <div className="form-field form-field--wide">
                <ClientFieldLabel htmlFor="income-sources" missing={missingFieldSet.has('incomeSourcesIfUnemployed')}>Current sources of income</ClientFieldLabel>
                <textarea
                  id="income-sources"
                  rows="2"
                  {...errorAttributes('incomeSourcesIfUnemployed')}
                  value={client.employment.incomeSourcesIfUnemployed}
                  onChange={(event) => updateEmployment({ incomeSourcesIfUnemployed: event.target.value })}
                />
                <FieldFormatWarning field="incomeSourcesIfUnemployed" errors={errors} />
              </div>
            )}
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">Reason(s) for Request</h2>
          <fieldset className="form-fieldset">
            <legend className="field-label">
              Select all that apply
              <FieldWarning missing={missingFieldSet.has('reasons')} />
            </legend>
            <div className="choice-row">
              {REASONS.map(([value, label]) => (
                <label className="form-check" key={value}>
                  <input
                    type="checkbox"
                    name="reasons"
                    value={value}
                    checked={reasons.includes(value)}
                    onChange={(event) => updateClient({
                      reasons: event.target.checked
                        ? REASONS.map(([v]) => v).filter((v) => v === value || reasons.includes(v))
                        : reasons.filter((v) => v !== value),
                    })}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          {reasons.includes('OTHER') && (
            <div className="form-field form-field--wide other-reason-field">
              <ClientFieldLabel htmlFor="other-reason" missing={missingFieldSet.has('otherReasonExplanation')}>Explain the reason</ClientFieldLabel>
              <textarea
                id="other-reason"
                rows="3"
                {...errorAttributes('otherReasonExplanation')}
                value={client.otherReasonExplanation}
                onChange={(event) => updateClient({ otherReasonExplanation: event.target.value })}
              />
              <FieldFormatWarning field="otherReasonExplanation" errors={errors} />
            </div>
          )}
        </section>

        <div className="page-nav">
          <button type="button" className="button-back" onClick={() => navigate('/upload')}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M19 12H5m0 0 6-6m-6 6 6 6" />
            </svg>
            Back
          </button>
          <button type="submit" className="button-next">
            Review and edit
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12h14m0 0-6-6m6 6-6 6" />
            </svg>
          </button>
        </div>
      </form>
      {confirmMissingOpen && (
        <div className="missing-confirm-backdrop">
          <section
            className="missing-confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="missing-confirm-title"
            aria-describedby="missing-confirm-description"
          >
            <h2 id="missing-confirm-title">These fields are missing, continue anyway?</h2>
            <p id="missing-confirm-description">The following information will be blank on the application forms:</p>
            <ul>
              {missingFields.map(({ field, label }) => <li key={field}>{label}</li>)}
            </ul>
            {formattingWarnings.length > 0 && (
              <>
                <h3>Fields with formatting issues:</h3>
                <ul>
                  {formattingWarnings.map(({ field, label, message }) => (
                    <li key={field}><strong>{label}:</strong> {message}</li>
                  ))}
                </ul>
              </>
            )}
            <div className="missing-confirm-actions">
              <button type="button" className="button-back" onClick={() => setConfirmMissingOpen(false)}>
                Go back
              </button>
              <button type="button" className="button-next" onClick={continueWithMissingFields}>
                Continue anyway
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
    </>
  )
}

function ClientFieldLabel({ htmlFor, missing, children }) {
  return (
    <label className={['field-label', missing && 'has-missing'].filter(Boolean).join(' ')} htmlFor={htmlFor}>
      {children}
    </label>
  )
}

function FieldWarning({ missing }) {
  if (!missing) return null
  return <span className="client-field-warning" role="img" aria-label="Missing information" title="Missing information">⚠</span>
}

function FieldFormatWarning({ field, errors }) {
  if (!errors[field]) return null
  return <p id={`${field}-error`} className="field-warning">{errors[field]}</p>
}
