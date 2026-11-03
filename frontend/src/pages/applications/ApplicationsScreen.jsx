import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import AppNav from '../../shared/AppNav.jsx'
import { formatCharges, formatDate } from '../upload/ExtractedInfo.jsx'
import { useWorkflow } from '../../state/WorkflowContext.jsx'
import CommonPleasForm, {
  commonPleasClientFields,
  commonPleasFormFromCase,
  isCommonPleasFormComplete,
} from './CommonPleasForm.jsx'
import MunicipalForm, {
  isMunicipalFormComplete,
  municipalClientFields,
  municipalFormFromCase,
} from './MunicipalForm.jsx'
import './ApplicationsScreen.css'

export const COURTS = [
  { courtForm: 'COMMON_PLEAS', label: 'Hamilton County Common Pleas' },
  { courtForm: 'MUNICIPAL', label: 'Hamilton County Municipal Court' },
  { courtForm: null, label: 'Other courts' },
]

export const FORM_TITLES = {
  COMMON_PLEAS: 'Hamilton County Common Pleas Sealing and Expungement Packet',
  MUNICIPAL: 'Hamilton County Municipal Court Sealing/Expungement Application',
}

// Each court's form: how to prefill it from a case, when it's complete, its fields,
// and how it formats the client info
const FORMS = {
  COMMON_PLEAS: {
    fromCase: commonPleasFormFromCase,
    isComplete: isCommonPleasFormComplete,
    Component: CommonPleasForm,
    clientFields: commonPleasClientFields,
  },
  MUNICIPAL: {
    fromCase: municipalFormFromCase,
    isComplete: isMunicipalFormComplete,
    Component: MunicipalForm,
    clientFields: municipalClientFields,
  },
}

// Tab id for a court's Formatted Client Info tab; the other tabs use case ids
const CLIENT_TAB = 'client'

function prefillForms(cases, client) {
  return Object.fromEntries(
    cases.filter((c) => FORMS[c.courtForm]).map((c) => {
      const form = FORMS[c.courtForm].fromCase(c)
      if (c.courtForm === 'COMMON_PLEAS') {
        form.reasons = client.primaryReason ? [client.primaryReason] : []
        form.otherReason = client.otherReasonExplanation ?? ''
      }
      return [c.id, form]
    }),
  )
}

// A court tab opens on its Formatted Client Info tab, or its first case if it has no form
function firstTab(courtForm, cases) {
  return FORMS[courtForm] ? CLIENT_TAB : cases.find((c) => c.courtForm === courtForm).id
}

// A line is missing when it has no value and nothing to show instead
function hasMissing(lines) {
  return lines.some(([, value, empty]) => !value && !empty)
}

// One tab per court. Inside it, a Formatted Client Info tab and one numbered tab per case.
export default function ApplicationsScreen() {
  const navigate = useNavigate()
  const { workflow, setWorkflow } = useWorkflow()
  const { client, cases } = workflow
  const startCourt = COURTS.find((court) => cases.some((c) => c.courtForm === court.courtForm))
  const [activeCourt, setActiveCourt] = useState(startCourt?.courtForm)
  const [activeTab, setActiveTab] = useState(() => startCourt && firstTab(startCourt.courtForm, cases))
  const [forms, setForms] = useState(() => workflow.forms ?? prefillForms(cases, client))

  if (!client || cases.length === 0) {
    return <Navigate to="/upload" replace />
  }

  const courts = COURTS.filter((court) => cases.some((c) => c.courtForm === court.courtForm))
  const courtCases = cases.filter((c) => c.courtForm === activeCourt)
  const courtForm = FORMS[activeCourt]
  const clientLines = courtForm?.clientFields(client)
  const active = cases.find((c) => c.id === activeTab)
  const Form = courtForm?.Component

  function isComplete(c) {
    return FORMS[c.courtForm]?.isComplete(forms[c.id]) ?? false
  }

  function updateForm(changes) {
    const next = { ...forms, [active.id]: { ...forms[active.id], ...changes } }
    setForms(next)
    setWorkflow((current) => ({ ...current, forms: next }))
  }

  function openCourt(court) {
    setActiveCourt(court)
    setActiveTab(firstTab(court, cases))
  }

  // Pass the data back so Client Info keeps the edits
  function goToClientInfo() {
    setWorkflow((current) => ({ ...current, forms }))
    navigate('/client-info')
  }

  function goToDownload() {
    setWorkflow((current) => ({ ...current, forms }))
    navigate('/download')
  }

  return (
    <>
      <AppNav />
    <main className="page">
      <p className="breadcrumb">Dashboard / {client.fullName} / Review &amp; Edit</p>
      <h1>Review &amp; Edit Applications</h1>

      <div className="court-tabs" role="tablist" aria-label="Courts">
        {courts.map((court) => (
          <button
            key={court.label}
            type="button"
            role="tab"
            className="court-tab"
            aria-selected={court.courtForm === activeCourt}
            onClick={() => openCourt(court.courtForm)}
          >
            {court.label}
          </button>
        ))}
      </div>

      <div className="application-tabs" role="tablist" aria-label="Applications">
        {clientLines && (
          <button
            type="button"
            role="tab"
            className={
              hasMissing(clientLines) ? 'application-tab client-tab' : 'application-tab client-tab is-complete'
            }
            aria-selected={activeTab === CLIENT_TAB}
            onClick={() => setActiveTab(CLIENT_TAB)}
          >
            Formatted Client Info
          </button>
        )}
        {courtCases.map((c, i) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            className={isComplete(c) ? 'application-tab is-complete' : 'application-tab'}
            aria-selected={c.id === activeTab}
            aria-label={`Application ${i + 1}${isComplete(c) ? ', complete' : ''}`}
            onClick={() => setActiveTab(c.id)}
          >
            {i + 1}
          </button>
        ))}
      </div>

      {activeTab === CLIENT_TAB ? (
        <FormattedClientInfo
          lines={clientLines}
          formTitle={FORM_TITLES[activeCourt]}
          onEdit={goToClientInfo}
        />
      ) : (
        <>
          <section className="card">
            <h2 className="card-title">Case Information</h2>
            <CaseInformation caseInfo={active} />
          </section>

          <section className="card">
            <h2 className="card-title">{FORM_TITLES[activeCourt] ?? 'Application'}</h2>
            {Form ? (
              <Form key={active.id} form={forms[active.id]} onChange={updateForm} />
            ) : (
              <p className="hint">No Hamilton County court form for this case.</p>
            )}
          </section>
        </>
      )}

      <div className="page-nav">
        <button type="button" className="button-back" onClick={goToClientInfo}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M19 12H5m0 0 6-6m-6 6 6 6" />
          </svg>
          Back
        </button>
        {/* TODO: enable only when every court form (and its client info) is complete, once Client Info is finished */}
        <button
          type="button"
          className="button-next"
          onClick={goToDownload}
        >
          Next
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h14m0 0-6-6m6 6-6 6" />
          </svg>
        </button>
      </div>
    </main>
    </>
  )
}

// Read-only preview of the client info as this court's form will print it.
// The details themselves are edited on the Client Info page.
function FormattedClientInfo({ lines, formTitle, onEdit }) {
  return (
    <section className="card">
      <h2 className="card-title">
        Formatted Client Info
        {hasMissing(lines) && (
          <span className="required-missing" title="Some client info is missing">
            {' '}⚠<span className="visually-hidden"> Some client info is missing</span>
          </span>
        )}
      </h2>
      <p className="hint preview-note">
        Preview of how the client info will be filled in on the {formTitle}. Change the client&apos;s
        details on the Client Info page.
      </p>
      <dl className="case-info-list wide-labels">
        {lines.map(([label, value, empty]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || empty || <span className="required-missing">Missing</span>}</dd>
          </div>
        ))}
      </dl>
      <button type="button" className="button-back client-info-edit" onClick={onEdit}>
        Edit client info
      </button>
    </section>
  )
}

// The extracted spreadsheet info for one case, one line per item.
// Conviction and non-conviction rows come from different spreadsheet tables with different columns.
function CaseInformation({ caseInfo: c }) {
  const lines =
    c.category === 'CONVICTION'
      ? [
          ['Court', c.court],
          ['Case number', c.caseNumber],
          ['Charges', formatCharges(c.charges, c.degrees)],
          ['Conviction date', formatDate(c.convictionDate)],
          ['Sentence', c.sentence],
          ['Final discharge date', formatDate(c.finalDischargeDate)],
          ['Restitution owed', c.restitutionOwed],
          ['Money owed', c.moneyOwed],
          ['Judge', c.judgeName],
          ['Eligibility', c.eligibility],
          ['Notes', c.notes],
        ]
      : [
          ['Court', c.court],
          ['Case number', c.caseNumber],
          ['Charges', formatCharges(c.charges, c.degrees)],
          ['Disposition', c.disposition],
          ['Date of decision', formatDate(c.decisionDate)],
          ['Judge', c.judgeName],
          ['Eligibility', c.eligibility],
          ['Notes', c.notes],
        ]

  return (
    <dl className="case-info-list">
      {lines.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || '—'}</dd>
        </div>
      ))}
    </dl>
  )
}
