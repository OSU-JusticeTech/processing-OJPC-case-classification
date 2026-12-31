import { useMemo } from 'react'
import { HEADING, layoutChart, pathThrough } from './flowchartLayout.js'

const LINE = 18

const KIND_NAME = {
  start: 'Start',
  decision: 'Question',
  action: 'Step',
  clear: 'Cleared',
  bar: 'Bar',
  question: 'Open question',
  blocker: 'Obstacle',
  end: 'Answer',
}

function Lines({ lines, x, y, className }) {
  const top = y - ((lines.length - 1) * LINE) / 2
  return (
    <text className={className} textAnchor="middle" dominantBaseline="central">
      {lines.map((line, index) => (
        <tspan key={index} x={x} y={top + index * LINE}>
          {line}
        </tspan>
      ))}
    </text>
  )
}

function Shape({ node }) {
  const { x, y, width, height, lines, kind } = node
  if (kind === 'start') {
    return (
      <>
        <circle className="flow-dot" cx={x} cy={y + 12} r={11} />
        <Lines lines={lines} x={x} y={y - 14} />
      </>
    )
  }
  if (kind === 'decision') {
    const points = [
      [x, y - height / 2],
      [x + width / 2, y],
      [x, y + height / 2],
      [x - width / 2, y],
    ]
    return (
      <>
        <polygon className="flow-shape" points={points.join(' ')} />
        <Lines lines={lines} x={x} y={y} />
      </>
    )
  }
  const box = kind === 'end' ? height - 34 : height
  const middle = y - height / 2 + box / 2
  return (
    <>
      <rect
        className="flow-shape"
        x={x - width / 2}
        y={y - height / 2}
        width={width}
        height={box}
        rx={10}
      />
      <Lines lines={lines} x={x} y={middle} />
      {kind === 'end' && (
        <>
          <path className="flow-edge" d={`M${x},${y + height / 2 - 34}v10`} />
          <circle className="flow-ring" cx={x} cy={y + height / 2 - 12} r={11} />
          <circle className="flow-dot" cx={x} cy={y + height / 2 - 12} r={6} />
        </>
      )}
    </>
  )
}

/** The chart itself. Every step is a button that reports itself when chosen. */
export default function Flowchart({ chart, zoom, selected, onSelect }) {
  const layout = useMemo(() => layoutChart(chart), [chart])
  const arrow = 'url(#flow-arrow)'

  return (
    <svg
      className="flow-svg"
      width={layout.width * zoom}
      height={layout.height * zoom}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      role="group"
      aria-label="Decision flowchart"
    >
      <defs>
        <marker
          id="flow-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerUnits="userSpaceOnUse"
          markerWidth="12"
          markerHeight="12"
          orient="auto-start-reverse"
        >
          <path className="flow-arrowhead" d="M0,0L10,5L0,10z" />
        </marker>
      </defs>

      {layout.sections.map((section) => (
        <g key={section.id}>
          <rect
            className="flow-frame"
            x={section.x}
            y={section.y}
            width={section.width}
            height={section.height}
          />
          <rect
            className="flow-heading"
            x={section.x}
            y={section.y}
            width={section.width}
            height={HEADING}
          />
          <text className="flow-title" x={section.x + 20} y={section.y + 28}>
            {section.number}. {section.title}
            <tspan className="flow-citation" dx={12}>
              {section.citation}
            </tspan>
          </text>
          <text className="flow-summary" x={section.x + 20} y={section.y + 50}>
            {section.summary}
          </text>
        </g>
      ))}

      {layout.links.map((link) => (
        <path
          key={link.id}
          className="flow-edge"
          d={pathThrough(link.points)}
          markerEnd={arrow}
        />
      ))}

      {layout.sections.map((section) => (
        <g key={section.id} role="group" aria-label={section.title}>
          {section.edges.map((edge) => (
            <path
              key={`${edge.from}-${edge.answer}-${edge.to}`}
              className={`flow-edge${
                selected === edge.from || (edge.to && selected === edge.to)
                  ? ' is-selected'
                  : ''
              }`}
              d={pathThrough(edge.points)}
              markerEnd={edge.to || section.exit?.merge ? arrow : undefined}
            />
          ))}
          {section.exit?.merge && (
            <rect
              className="flow-merge"
              x={section.exit.x - 8}
              y={section.exit.y - 8}
              width={16}
              height={16}
              transform={`rotate(45 ${section.exit.x} ${section.exit.y})`}
            />
          )}
          {section.edges
            .filter((edge) => edge.labelAt)
            .map((edge) => (
              <Lines
                key={`${edge.from}-${edge.answer}-label`}
                className="flow-guard"
                lines={edge.lines}
                x={edge.labelAt.x}
                y={edge.labelAt.y}
              />
            ))}
          {section.nodes.map((node) => (
            <g
              key={node.id}
              className={`flow-node flow-node--${node.kind}${
                node.outcome ? ` flow-node--${node.outcome}` : ''
              }${selected === node.id ? ' is-selected' : ''}`}
              role="button"
              tabIndex={0}
              aria-pressed={selected === node.id}
              aria-label={`${KIND_NAME[node.kind]}: ${node.text}`}
              onClick={() => onSelect(node.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onSelect(node.id)
                }
              }}
            >
              <Shape node={node} />
            </g>
          ))}
        </g>
      ))}
    </svg>
  )
}
