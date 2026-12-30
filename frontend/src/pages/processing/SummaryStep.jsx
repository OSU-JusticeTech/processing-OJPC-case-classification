import { sessionVersion, createSessionObjectUrl, revokeSessionObjectUrl } from '../../state/sessionData.js'
import { useState } from 'react'
import { downloadCaseWorkbook } from '../../api/processing.js'
import EligibilityPanel, { outcomeLabel } from './EligibilityPanel.jsx'
import Breadcrumb from '../../shared/Breadcrumb.jsx'
import ParseWarning from '../../shared/ParseWarning.jsx'

function display(value) {
  if (value === null || value === undefined || value === '') return '—'
  return String(value)
}

/*
 * Labels come from EligibilityPanel rather than a second copy here. They used
 * to be duplicated, which is how the two screens could drift on what the same
 * outcome is called.
 */
function Verdict({ result }) {
  if (!result?.outcome) return <span className="field-value">—</span>
  return (
    <span className={`verdict verdict--${result.outcome.replace(/_/g, '-')}`}>
      {outcomeLabel(result.outcome, result.earliest_date)}
    </span>
  )
}

export default function SummaryStep({
  caseRecord,
  signature,
  eligibility = null,
  eligibilityError = null,
  onEligibilityRefresh = () => {},
  onHome,
  // Set when this is one of several cases for a person found by name.
  queue = null,
  busy = false,
  error = null,
}) {
  const [downloadError, setDownloadError] = useState(null)
  const [downloading, setDownloading] = useState(false)
  const client = caseRecord?.client || {}
  const charges = caseRecord?.charges || []
  const isCivil =
    caseRecord?.case_category === 'civil' || !caseRecord?.charges_applicable

  // charge_id -> engine entry, so each table row shows the determination for
  // that charge rather than a case-level summary.
  const byCharge = new Map(
    (eligibility?.charges || []).map((entry) => [entry.charge_id, entry]),
  )

  // The CHS workbook is built from the recorded engine evaluation and has no
  // column for an override, and the Submission team picks the filing by
  // reading that cell. So an override makes the workbook disagree with this
  // screen, and the API refuses to produce one. Say so here rather than
  // letting the reviewer find out from a failed download.
  const overriddenCharges = (eligibility?.charges || []).flatMap((entry) =>
    ['seal', 'expunge'].flatMap((remedy) => {
      const scenarios = [entry.default, ...Object.values(entry.scenarios || {})]
      return scenarios
        .filter((s) => s?.[remedy]?.override?.active)
        .map(() => ({ chargeId: entry.charge_id, remedy }))
    }),
  )
  const holds = eligibility?.holds || []
  const exportBlocked = overriddenCharges.length > 0 || holds.length > 0

  async function handleDownload() {
    const version = sessionVersion()
    setDownloadError(null)
    setDownloading(true)
    try {
      const { blob, filename } = await downloadCaseWorkbook({
        caseId: caseRecord.id,
        signedBy: signature?.signedBy,
      })
      const url = createSessionObjectUrl(blob, version)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      revokeSessionObjectUrl(url)
    } catch (err) {
      setDownloadError(err.message || 'Download failed.')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <main className="processing-page">
      <Breadcrumb trail={['Case search']} current="Summary" />
      <h1>Case summary</h1>
      <ParseWarning anomalies={caseRecord?.anomalies} />
      <p className="page-intro">
        Review the validated case information and provisional eligibility
        results. Download the CHS workbook for the Submission workflow, or
        return home to search another case.
      </p>

      {signature?.signedBy && (
        <p className="banner banner--success" role="status">
          Validated and signed by {signature.signedBy}
          {signature.signedAt
            ? ` on ${new Date(signature.signedAt).toLocaleString()}`
            : ''}
          .
        </p>
      )}

      {holds.length > 0 && (
        <div className="banner banner--warning" role="status">
          <strong>CHS export is on hold for this case.</strong> A rule its
          results use is under review: {holds.map((hold) => hold.rule).join('; ')}.
          It can be exported once the hold is lifted.
        </div>
      )}

      {overriddenCharges.length > 0 && (
        <div className="banner banner--warning" role="status">
          <strong>CHS export is on hold for this case.</strong>{' '}
          {overriddenCharges.length === 1
            ? 'An attorney override is recorded on '
            : `Attorney overrides are recorded on `}
          {overriddenCharges
            .map((o) => `charge ${o.chargeId} (${o.remedy})`)
            .join(', ')}
          . The workbook can only carry the automatic determination, and the
          Submission team reads that cell to choose the filing, so exporting now
          would send them the result the attorney overruled. The override, its
          reason, and the engine&rsquo;s reasoning at the time are saved on the
          record either way. Remove the override to export the automatic
          determination.
        </div>
      )}

      {downloadError && (
        <p className="banner banner--error" role="alert">
          {downloadError}
        </p>
      )}

      <section className="card">
        <h2 className="card-title">Client</h2>
        <div className="client-info">
          <SummaryField label="Name" value={client.full_name} />
          <SummaryField label="Date of birth" value={client.date_of_birth} />
          <SummaryField label="Aliases" value={client.aliases} />
          <SummaryField label="Notes" value={client.notes} />
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">Case</h2>
        <div className="client-info">
          <SummaryField label="Case number" value={caseRecord?.case_number} />
          <SummaryField label="Court" value={caseRecord?.court} />
          <SummaryField label="Judge" value={caseRecord?.judge} />
          <SummaryField label="Category" value={caseRecord?.case_category} />
          <SummaryField label="Status" value={caseRecord?.status} />
          <SummaryField label="Filed date" value={caseRecord?.filed_date} />
          <SummaryField label="Case type" value={caseRecord?.case_type} />
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">Charges, dispositions &amp; eligibility</h2>
        {isCivil ? (
          <p className="hint">
            Civil case — no charge eligibility rows. Civil matters are not
            treated as criminal convictions.
          </p>
        ) : charges.length === 0 ? (
          <p className="hint">No charges recorded.</p>
        ) : (
          <table className="case-table">
            <thead>
              <tr>
                <th>Count</th>
                <th>Charge</th>
                <th>Degree</th>
                <th>Disposition</th>
                <th>Date</th>
                <th>Sealing</th>
                <th>Expungement</th>
              </tr>
            </thead>
            <tbody>
              {charges.map((charge, index) => {
                const entry = byCharge.get(charge.id)
                // A charge the engine grouped under R.C. 2953.32(A)(3) has two
                // readings; the table shows the default and the panel below
                // shows both.
                const result = entry?.default
                return (
                  <tr key={charge.id || index}>
                    <td>{display(charge.count_number)}</td>
                    <td>{display(charge.raw_offense_text)}</td>
                    <td>{display(charge.degree)}</td>
                    <td>{display(charge.disposition_raw || charge.outcome)}</td>
                    <td>{display(charge.disposition_date)}</td>
                    <td><Verdict result={result?.seal} /></td>
                    <td><Verdict result={result?.expunge} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        <p className="hint">
          Outcomes come from the rules engine, evaluated against the
          information signed above. The assessment below cites the rule behind
          each one.
        </p>
      </section>

      {eligibilityError && (
        <p className="banner banner--error" role="alert">
          The case was saved, but eligibility could not be evaluated:{' '}
          {eligibilityError}
        </p>
      )}

      {!isCivil && !eligibility && !eligibilityError && (
        <p className="banner banner--warning" role="note">
          No eligibility assessment was returned for this case.
        </p>
      )}

      <EligibilityPanel
        payload={eligibility}
        // After sign, freeze the assessment so Download cannot ship a newer
        // evaluation than the one tied to the signature.
        readOnly={Boolean(signature?.signedBy)}
        onRefresh={signature?.signedBy ? undefined : onEligibilityRefresh}
        anomalies={caseRecord?.anomalies || []}
      />

      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}

      {queue && (
        <p>
          Case {queue.position} of {queue.total} for {queue.name}.
          {!queue.onNext && ' This is the last one.'}
        </p>
      )}

      <div className="action-row result-actions">
        <button type="button" className="button-secondary" onClick={onHome}>
          Home
        </button>
        {queue?.onNext && (
          <button
            type="button"
            className="button-secondary"
            disabled={busy}
            onClick={queue.onNext}
          >
            {busy ? 'Opening…' : 'Validate next case'}
          </button>
        )}
        <button
          type="button"
          className="button-primary"
          disabled={downloading || !caseRecord?.id || exportBlocked}
          onClick={handleDownload}
          title={
            holds.length > 0
              ? 'Blocked: a rule this case uses is under review.'
              : exportBlocked
                ? 'Blocked: an attorney override is recorded that the workbook cannot carry.'
                : undefined
          }
        >
          {downloading ? 'Preparing…' : 'Download'}
        </button>
      </div>

    </main>
  )
}

function SummaryField({ label, value }) {
  return (
    <div>
      <p className="field-label">{label}</p>
      <p className="field-value">{display(value)}</p>
    </div>
  )
}
