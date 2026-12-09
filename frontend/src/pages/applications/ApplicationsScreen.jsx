import { useId, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { formatCharges, formatDate } from '../upload/ExtractedInfo.jsx'
import { useWorkflow } from '../../state/WorkflowContext.jsx'
import CommonPleasForm, {
  commonPleasClientFields,
  commonPleasFormFromCase,
  commonPleasMissing,
  COMMON_PLEAS_FIELD_LABELS,
} from './CommonPleasForm.jsx'
import MunicipalForm, {
  municipalClientFields,
  municipalFormFromCase,
  municipalMissing,
  MUNICIPAL_FIELD_LABELS,
} from './MunicipalForm.jsx'
import { MissingIcon } from './FieldLabel.jsx'
import './ApplicationsScreen.css'
import Breadcrumb from '../../shared/Breadcrumb.jsx'

export const COURTS = [
  { courtForm: 'COMMON_PLEAS', label: 'Hamilton County Common Pleas' },
  { courtForm: 'MUNICIPAL', label: 'Hamilton County Municipal Court' },
  { courtForm: null, label: 'Other courts' },
]

export const FORM_TITLES = {
  COMMON_PLEAS: 'Hamilton County Common Pleas Sealing and Expungement Packet',
  MUNICIPAL: 'Hamilton County Municipal Court Sealing/Expungement Application',
}

// Each court's form: how to prefill it from a case, which fields are missing, its fields,
// and how it formats the client info
const FORMS = {
  COMMON_PLEAS: {
    fromCase: commonPleasFormFromCase,
    missing: commonPleasMissing,
    fieldLabels: COMMON_PLEAS_FIELD_LABELS,
    Component: CommonPleasForm,
    clientFields: commonPleasClientFields,
  },
  MUNICIPAL: {
    fromCase: municipalFormFromCase,
    missing: municipalMissing,
    fieldLabels: MUNICIPAL_FIELD_LABELS,
    Component: MunicipalForm,
    clientFields: municipalClientFields,
  },
}

// Tab id for a court's Formatted client information tab; the other tabs use case ids
const CLIENT_TAB = 'client'

export function prefillForms(cases, client) {
  return Object.fromEntries(
    cases.filter((c) => FORMS[c.courtForm]).map((c) => {
      const form = FORMS[c.courtForm].fromCase(c)
      if (c.courtForm === 'COMMON_PLEAS') {
        form.reasons = [...(client.reasons ?? [])]
        form.otherReason = client.otherReasonExplanation ?? ''
      }
      return [c.id, form]
    }),
  )
}

// A court tab opens on its Formatted client information tab, or its first case if it has no form
function firstTab(courtForm, cases) {
  return FORMS[courtForm] ? CLIENT_TAB : cases.find((c) => c.courtForm === courtForm).id
}

// Labels of the client lines with no value and nothing to show instead
function missingClientLabels(lines) {
  return lines.filter(([, value, empty]) => !value && !empty).map(([label]) => label.split(' (')[0])
}

// How many fields each court-form case is missing, counting the client info that prints on its form
export function missingByCase(cases, forms, client) {
  return cases
    .filter((c) => FORMS[c.courtForm] && forms[c.id])
    .map((c) => ({
      caseInfo: c,
      missing: FORMS[c.courtForm].missing(forms[c.id]).length
        + missingClientLabels(FORMS[c.courtForm].clientFields(client)).length,
    }))
}

// A case's tab is labelled with its case number as edited on its form (the spreadsheet's
// for a case with no form), or numbered if it has none
function caseTabLabel(caseNumber, index) {
  return caseNumber?.trim() || `Application ${index + 1}`
}

function tabStatus(missing) {
  return missing === 0 ? 'is-complete' : 'has-missing'
}

// One tab per court. Each court has a Formatted client information tab and one tab per application, labelled by case number.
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
  const active = cases.find((c) => c.id === activeTab)
  const Form = courtForm?.Component
  const clientLines = courtForm?.clientFields(client)

  // Labels of the case's missing form fields; null for a case with no court form
  function missingFields(c) {
    const form = FORMS[c.courtForm]
    return form ? form.missing(forms[c.id]).map((field) => form.fieldLabels[field]) : null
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
    <main className="page">
      <Breadcrumb trail={[client.fullName]} current="Review &amp; edit" />
      <h1>Review &amp; edit</h1>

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
          <StatusTab
            label="Formatted client information"
            name="Formatted client information"
            missing={missingClientLabels(clientLines)}
            showCount={false}
            statusColor={false}
            selected={activeTab === CLIENT_TAB}
            onClick={() => setActiveTab(CLIENT_TAB)}
          />
        )}
        {courtCases.map((c, i) => (
          <StatusTab
            key={c.id}
            label={caseTabLabel(forms[c.id]?.caseNumber ?? c.caseNumber, i)}
            name={caseTabLabel(forms[c.id]?.caseNumber ?? c.caseNumber, i)}
            missing={missingFields(c)}
            selected={c.id === activeTab}
            onClick={() => setActiveTab(c.id)}
          />
        ))}
      </div>

      {activeTab === CLIENT_TAB ? (
        <FormattedClientInfo lines={clientLines} formTitle={FORM_TITLES[activeCourt]} onEdit={goToClientInfo} />
      ) : (
        <>
          <section className="card">
            <h2 className="card-title">Case information</h2>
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

// Green when complete, amber with a count when fields are missing; hovering names them.
// A case with no court form has no status.
function StatusTab({ label, name, missing, selected, onClick, showCount = true, statusColor = true }) {
  const status = missing === null ? '' : missing.length === 0 ? ', complete' : `, ${missing.length} missing`
  const hint = missing === null ? undefined : missing.length === 0 ? 'Complete' : `Missing: ${missing.join(', ')}`
  return (
    <button
      type="button"
      role="tab"
      className={['application-tab', statusColor && missing !== null && tabStatus(missing.length)]
        .filter(Boolean).join(' ')}
      aria-selected={selected}
      aria-label={`${name}${status}`}
      title={hint}
      onClick={onClick}
    >
      {label}
      {showCount && missing?.length > 0 && (
        <span className="missing-count" aria-hidden="true">{missing.length}</span>
      )}
    </button>
  )
}

// Read-only preview of the client info as this court's form will print it.
// The details themselves are edited on the Client Info page.
function FormattedClientInfo({ lines, formTitle, onEdit }) {
  const missing = missingClientLabels(lines).length
  return (
    <section className="card">
      <h2 className="card-title">
        Formatted client information
        {missing > 0 && (
          <span className="missing-icon" title="Some client information is missing">
            <span aria-hidden="true">⚠</span>
            <span className="visually-hidden">{`, ${missing} missing`}</span>
          </span>
        )}
      </h2>
      <p className="hint preview-note">
        How the client information will be filled in on the {formTitle}.
      </p>
      <dl className="case-info-list wide-labels">
        {lines.map(([label, value, empty, hint]) => (
          <div key={label}>
            <dt>
              {hint ? <><span>{label}</span><InfoTip text={hint} /></> : label}
            </dt>
            <dd>{value || empty || <MissingIcon />}</dd>
          </div>
        ))}
      </dl>
      <button type="button" className="button-back client-info-edit" onClick={onEdit}>
        Edit client information
      </button>
    </section>
  )
}

// ⓘ next to a label; hovering or clicking it shows the hint
function InfoTip({ text }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <span className="info-tip">
      <button
        type="button"
        className="info-tip-button"
        aria-label="More information"
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onBlur={() => setOpen(false)}
      >
        ⓘ
      </button>
      <span id={id} role="tooltip" className={open ? 'info-tip-text is-open' : 'info-tip-text'}>
        {text}
      </span>
    </span>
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
          ['Eligibility', c.eligibility],
          ['Notes', c.notes],
        ]
      : [
          ['Court', c.court],
          ['Case number', c.caseNumber],
          ['Charges', formatCharges(c.charges, c.degrees)],
          ['Disposition', c.disposition],
          ['Date of decision', formatDate(c.decisionDate)],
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
