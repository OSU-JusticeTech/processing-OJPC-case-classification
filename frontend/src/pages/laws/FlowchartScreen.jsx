import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { fetchFlowchart, listRulesets } from '../../api/laws.js'
import AppNav from '../../shared/AppNav.jsx'
import Breadcrumb from '../../shared/Breadcrumb.jsx'
import '../processing/ProcessingScreen.css'
import './LawRulesScreen.css'
import './FlowchartScreen.css'
import Flowchart from './Flowchart.jsx'
import { FLAG_LABEL, REMEDY_LABEL, statuteLabel } from './labels.js'

const LEGEND = [
  ['decision', 'Question the tool asks'],
  ['clear', 'Cleared'],
  ['question', 'Open question for a person'],
  ['blocker', 'Not yet'],
  ['bar', 'Barred by statute'],
]

const ZOOMS = [0.5, 0.65, 0.8, 1, 1.25, 1.5]

export default function FlowchartScreen() {
  const [params, setParams] = useSearchParams()
  const version = params.get('version')
  const remedy = params.get('remedy') === 'expunge' ? 'expunge' : 'seal'
  const ended = params.get('ended') === 'other' ? 'other' : 'conviction'
  const [rulesets, setRulesets] = useState([])
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(null)
  const [zoom, setZoom] = useState(0.8)
  const scroller = useRef(null)
  const zoomFrom = useRef(null)

  useEffect(() => {
    listRulesets()
      .then((body) => {
        setRulesets(body.rulesets || [])
        if (!version && body.rulesets?.[0]) {
          change({ version: body.rulesets[0].version }, true)
        }
      })
      .catch((err) => setError(err.message || 'Could not load the rulesets.'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!version) return undefined
    let current = true
    setError(null)
    // Cleared rather than left up: the old chart under the new version's name
    // would be a wrong statement of the law.
    setData(null)
    fetchFlowchart(version)
      .then((body) => current && setData(body))
      .catch(
        (err) =>
          current && setError(err.message || 'Could not load that flowchart.'),
      )
    return () => {
      current = false
    }
  }, [version])

  const chart =
    data?.charts[ended === 'other' ? `${remedy}_non_conviction` : remedy]

  // The chart is centred, so start with its middle in view.
  useEffect(() => {
    const box = scroller.current
    if (box) box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
  }, [chart])

  // Zooming keeps whatever is in the middle of the view in the middle.
  useLayoutEffect(() => {
    const box = scroller.current
    const middle = zoomFrom.current
    if (!box || !middle) return
    zoomFrom.current = null
    box.scrollLeft = middle.x * box.scrollWidth - box.clientWidth / 2
    box.scrollTop = middle.y * box.scrollHeight - box.clientHeight / 2
  }, [zoom])

  function changeZoom(next) {
    const box = scroller.current
    zoomFrom.current = {
      x: (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth,
      y: (box.scrollTop + box.clientHeight / 2) / box.scrollHeight,
    }
    setZoom(next)
  }

  function change(next, replace = false) {
    setParams(
      (previous) => {
        const merged = new URLSearchParams(previous)
        for (const [key, value] of Object.entries(next)) merged.set(key, value)
        return merged
      },
      { replace },
    )
  }

  const section = chart?.sections.find((s) =>
    s.nodes.some((node) => node.id === selected),
  )
  const node = section?.nodes.find((n) => n.id === selected)
  const step = ZOOMS.indexOf(zoom)

  return (
    <>
      <AppNav />
      <main className="processing-page flow-page">
        <Breadcrumb
          trail={[{ label: 'Law rules', to: '/laws' }]}
          current="Decision flowchart"
        />
        <h1>Decision flowchart</h1>
        <p className="page-intro laws-intro">
          Every question the tool asks about one charge, in order, and where each
          answer leads. Charges that did not end in a conviction have their own
          chart. Waiting periods and statute lists come from the ruleset
          selected here.
        </p>

        <div className="flow-toolbar">
          <div className="flow-remedies" role="group" aria-label="Remedy">
            {['seal', 'expunge'].map((value) => (
              <button
                key={value}
                type="button"
                className={remedy === value ? 'button-primary' : 'button-secondary'}
                aria-pressed={remedy === value}
                onClick={() => change({ remedy: value })}
              >
                {REMEDY_LABEL[value]}
              </button>
            ))}
          </div>
          <div className="flow-remedies" role="group" aria-label="How the charge ended">
            {[
              ['conviction', 'Conviction'],
              ['other', 'Non-conviction'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={ended === value ? 'button-primary' : 'button-secondary'}
                aria-pressed={ended === value}
                onClick={() => {
                  setSelected(null)
                  change({ ended: value })
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flow-version">
            <span className="field-label">Ruleset version</span>
            <select
              value={version ?? ''}
              onChange={(e) => change({ version: e.target.value })}
            >
              {rulesets.map((row) => (
                <option key={row.version} value={row.version}>
                  {row.version} — {row.status}
                </option>
              ))}
            </select>
          </label>
        </div>

        {data && !data.ruleset.approved_by && (
          <p className="hint">
            No attorney has approved this ruleset yet, so the chart shows how
            the tool behaves, not confirmed law.
          </p>
        )}
        {error && (
          <p className="banner banner--error" role="alert">
            {error}
          </p>
        )}
        {!error && !data && <p className="hint">Loading the flowchart…</p>}

        {chart && (
          <>
            <ul className="flow-legend" aria-label="Key">
              {LEGEND.map(([kind, label]) => (
                <li key={kind}>
                  <span className={`flow-swatch flow-swatch--${kind}`} />
                  {label}
                </li>
              ))}
            </ul>
            <div className="flow-layout">
              <div className="flow-canvas">
                <div className="flow-scroll" ref={scroller}>
                  <Flowchart
                    chart={chart}
                    zoom={zoom}
                    selected={selected}
                    onSelect={setSelected}
                  />
                </div>
                <div className="flow-zoom" role="group" aria-label="Zoom">
                  <button
                    type="button"
                    aria-label="Zoom in"
                    title="Zoom in"
                    disabled={step === ZOOMS.length - 1}
                    onClick={() => changeZoom(ZOOMS[step + 1])}
                  >
                    <Magnifier plus />
                  </button>
                  <span aria-live="polite">{Math.round(zoom * 100)}%</span>
                  <button
                    type="button"
                    aria-label="Zoom out"
                    title="Zoom out"
                    disabled={step === 0}
                    onClick={() => changeZoom(ZOOMS[step - 1])}
                  >
                    <Magnifier />
                  </button>
                </div>
              </div>
              <aside className="card flow-detail" aria-live="polite">
                {node ? (
                  <StepDetail
                    node={node}
                    section={section}
                    offenses={data.offenses}
                  />
                ) : (
                  <p className="hint">
                    Select any step to see what it means, the statute behind it
                    and which offences it catches.
                  </p>
                )}
              </aside>
            </div>
          </>
        )}
      </main>
    </>
  )
}

function Magnifier({ plus = false }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d={`m15.5 15.5 5 5M7.5 10.5h6${plus ? 'M10.5 7.5v6' : ''}`} />
    </svg>
  )
}

function StepDetail({ node, section, offenses }) {
  const names = new Map(section.nodes.map((n) => [n.id, n.text]))
  const answers = section.edges.filter((e) => e.from === node.id && e.label)
  const citation = node.citation || section.citation

  return (
    <>
      <p className="field-label">{section.title}</p>
      <h2 className="card-title">{node.text}</h2>
      {node.detail && <p>{node.detail}</p>}
      <p className="hint">{citation}</p>
      {answers.length > 0 && (
        <dl className="flow-answers">
          {answers.map((edge) => (
            <div key={edge.answer}>
              <dt>{edge.label}</dt>
              <dd>{names.get(edge.to) ?? 'Go to the next section'}</dd>
            </div>
          ))}
        </dl>
      )}
      {node.flags.map((flag) => {
        const caught = offenses.filter((offense) => offense.flags[flag])
        return (
          <details key={flag} className="flow-statutes">
            <summary>
              {FLAG_LABEL[flag] ?? flag}: {caught.length}{' '}
              {caught.length === 1 ? 'statute' : 'statutes'} in this ruleset
            </summary>
            <ul>
              {caught.map((offense) => (
                <li key={offense.id}>
                  {statuteLabel(offense.section, offense.subsection)}{' '}
                  {offense.name}
                  {offense.flags[flag].needs_fact_check
                    ? ' (depends on the case facts)'
                    : ''}
                </li>
              ))}
            </ul>
          </details>
        )
      })}
    </>
  )
}
