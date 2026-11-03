import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import AppNav from '../../shared/AppNav.jsx'
import { useWorkflow } from '../../state/WorkflowContext.jsx'
import { fullNameFromParts, validateClientInfo } from './clientInfo.js'
import './ClientInfoScreen.css'

const REASONS = [
  ['EMPLOYMENT', 'Employment'],
  ['HOUSING', 'Housing'],
  ['EDUCATION', 'Education'],
  ['OTHER', 'Other'],
]

export default function ClientInfoScreen() {
  const { workflow, setWorkflow } = useWorkflow()
  const navigate = useNavigate()
  const client = workflow.client
  const [submitAttempted, setSubmitAttempted] = useState(false)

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

  const errors = submitAttempted ? validateClientInfo(client) : {}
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

  function handleContinue(event) {
    event.preventDefault()
    setSubmitAttempted(true)
    if (Object.keys(validateClientInfo(client)).length > 0) return
    navigate('/applications')
  }

  const isUnemployed = client.employment.isEmployed === false

  return (
    <>
      <AppNav />
    <main className="page">
      <p className="breadcrumb">Dashboard / New Case / Client Info</p>
      <h1>Client Information</h1>

      <form className="client-info-form" noValidate onSubmit={handleContinue}>
        {Object.keys(errors).length > 0 && (
          <div className="banner banner--error validation-summary" role="alert">
            <p>Review the highlighted fields before continuing:</p>
            <ul>
              {Object.values(errors).map((message) => <li key={message}>{message}</li>)}
            </ul>
          </div>
        )}
        <section className="card">
          <h2 className="card-title">Personal Information</h2>
          <div className="client-form-grid">
            <div className="form-field">
              <label className="field-label" htmlFor="client-first-name">First name</label>
              <input
                id="client-first-name"
                autoComplete="given-name"
                {...errorAttributes('firstName')}
                value={client.firstName}
                onChange={(event) => updateName('firstName', event.target.value)}
              />
              <FieldError field="firstName" errors={errors} />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="client-last-name">Last name</label>
              <input
                id="client-last-name"
                autoComplete="family-name"
                {...errorAttributes('lastName')}
                value={client.lastName}
                onChange={(event) => updateName('lastName', event.target.value)}
              />
              <FieldError field="lastName" errors={errors} />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="client-dob">Date of birth</label>
              <input
                id="client-dob"
                type="date"
                autoComplete="bday"
                {...errorAttributes('dateOfBirth')}
                value={client.dateOfBirth}
                onChange={(event) => updateClient({ dateOfBirth: event.target.value })}
              />
              <FieldError field="dateOfBirth" errors={errors} />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="client-ssn">Social Security number</label>
              <input
                id="client-ssn"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]{3}-?[0-9]{2}-?[0-9]{4}"
                title="Enter 9 digits, with or without hyphens."
                {...errorAttributes('ssn')}
                value={client.ssn}
                onChange={(event) => updateClient({ ssn: event.target.value })}
              />
              <FieldError field="ssn" errors={errors} />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="client-phone">Phone number</label>
              <input
                id="client-phone"
                type="tel"
                autoComplete="tel"
                {...errorAttributes('phoneNumber')}
                value={client.phoneNumber}
                onChange={(event) => updateClient({ phoneNumber: event.target.value })}
              />
              <FieldError field="phoneNumber" errors={errors} />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="client-email">Email address</label>
              <input
                id="client-email"
                type="email"
                autoComplete="email"
                {...errorAttributes('email')}
                value={client.email}
                onChange={(event) => updateClient({ email: event.target.value })}
              />
              <FieldError field="email" errors={errors} />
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
              <label className="field-label" htmlFor="address-street">Street address</label>
              <input
                id="address-street"
                autoComplete="street-address"
                {...errorAttributes('street')}
                value={client.address.street}
                onChange={(event) => updateAddress({ street: event.target.value })}
              />
              <FieldError field="street" errors={errors} />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="address-city">City</label>
              <input
                id="address-city"
                autoComplete="address-level2"
                {...errorAttributes('city')}
                value={client.address.city}
                onChange={(event) => updateAddress({ city: event.target.value })}
              />
              <FieldError field="city" errors={errors} />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="address-state">State</label>
              <input
                id="address-state"
                autoComplete="address-level1"
                maxLength="2"
                pattern="[A-Za-z]{2}"
                title="Enter the two-letter state abbreviation."
                {...errorAttributes('state')}
                value={client.address.state}
                onChange={(event) => updateAddress({ state: event.target.value.toUpperCase() })}
              />
              <FieldError field="state" errors={errors} />
            </div>
            <div className="form-field">
              <label className="field-label" htmlFor="address-zip">ZIP code</label>
              <input
                id="address-zip"
                autoComplete="postal-code"
                inputMode="numeric"
                {...errorAttributes('zipCode')}
                value={client.address.zipCode}
                onChange={(event) => updateAddress({ zipCode: event.target.value })}
              />
              <FieldError field="zipCode" errors={errors} />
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
              <div className="form-field form-field--wide">
                <label className="field-label" htmlFor="address-future">New address before hearing</label>
                <textarea
                  id="address-future"
                  rows="2"
                  {...errorAttributes('futureAddressNote')}
                  value={client.address.futureAddressNote}
                  onChange={(event) => updateAddress({ futureAddressNote: event.target.value })}
                />
                <FieldError field="futureAddressNote" errors={errors} />
              </div>
            )}
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">Background</h2>
          <div className="client-form-grid">
            <div className="form-field form-field--wide">
              <label className="field-label" htmlFor="residential-history">Cities lived in since age 18</label>
              <textarea
                id="residential-history"
                rows="3"
                {...errorAttributes('residentialHistory')}
                value={client.residentialHistory.join('\n')}
                onChange={(event) => updateClient({ residentialHistory: event.target.value.split('\n') })}
              />
              <FieldError field="residentialHistory" errors={errors} />
              <p className="field-hint">Include cities for school, military service, and employment. One per line.</p>
            </div>
            <fieldset
              className="form-field form-field--wide form-fieldset"
              aria-invalid={Boolean(errors.isEmployed)}
              aria-describedby={errors.isEmployed ? 'isEmployed-error' : undefined}
            >
              <legend className="field-label">Employment status</legend>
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
              <FieldError field="isEmployed" errors={errors} />
            </fieldset>
            {client.employment.isEmployed === true && (
              <div className="form-field form-field--wide">
                <label className="field-label" htmlFor="current-employer">Current employer</label>
                <input
                  id="current-employer"
                  autoComplete="organization"
                  {...errorAttributes('currentEmployer')}
                  value={client.employment.currentEmployer}
                  onChange={(event) => updateEmployment({ currentEmployer: event.target.value })}
                />
                <FieldError field="currentEmployer" errors={errors} />
              </div>
            )}
            {isUnemployed && (
              <div className="form-field form-field--wide">
                <label className="field-label" htmlFor="income-sources">Current sources of income</label>
                <textarea
                  id="income-sources"
                  rows="2"
                  {...errorAttributes('incomeSourcesIfUnemployed')}
                  value={client.employment.incomeSourcesIfUnemployed}
                  onChange={(event) => updateEmployment({ incomeSourcesIfUnemployed: event.target.value })}
                />
                <FieldError field="incomeSourcesIfUnemployed" errors={errors} />
              </div>
            )}
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">Reason for Request</h2>
          <fieldset
            className="form-fieldset"
            aria-invalid={Boolean(errors.primaryReason)}
            aria-describedby={errors.primaryReason ? 'primaryReason-error' : undefined}
          >
            <legend className="field-label">Primary reason</legend>
            <div className="choice-row">
              {REASONS.map(([value, label]) => (
                <label className="form-check" key={value}>
                  <input
                    type="radio"
                    name="primary-reason"
                    value={value}
                    checked={client.primaryReason === value}
                    onChange={() => updateClient({ primaryReason: value })}
                  />
                  {label}
                </label>
              ))}
            </div>
            <FieldError field="primaryReason" errors={errors} />
          </fieldset>
          {client.primaryReason === 'OTHER' && (
            <div className="form-field form-field--wide other-reason-field">
              <label className="field-label" htmlFor="other-reason">Explain the reason</label>
              <textarea
                id="other-reason"
                rows="3"
                {...errorAttributes('otherReasonExplanation')}
                value={client.otherReasonExplanation}
                onChange={(event) => updateClient({ otherReasonExplanation: event.target.value })}
              />
              <FieldError field="otherReasonExplanation" errors={errors} />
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
    </main>
    </>
  )
}

function FieldError({ field, errors }) {
  if (!errors[field]) return null
  return <p id={`${field}-error`} className="field-error">{errors[field]}</p>
}
