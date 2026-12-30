import dagre from '@dagrejs/dagre'

/**
 * Turns the chart the API describes into positions to draw.
 *
 * Each section is laid out on its own and the sections are stacked, so the
 * chart always reads top to bottom however many steps the rules gain. Nothing
 * here knows what any step means.
 */

const LINE = 18
// Average glyph width of the 13px chart text. Measured rather than read from
// the browser so the layout is the same in tests and on every machine.
const CHAR = 6.9
export const HEADING = 64
const HEADER = HEADING + 30
const PAD = 28
const GAP = 44
const MIN_SECTION = 640

export function wrap(text, width) {
  const limit = Math.floor(width / CHAR)
  const lines = []
  let line = ''
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > limit) {
      lines.push(line)
      line = word
    } else {
      line = line ? `${line} ${word}` : word
    }
  }
  if (line) lines.push(line)
  return lines
}

export function measure(node) {
  if (node.kind === 'decision') {
    const lines = wrap(node.text, 178)
    // A box fits inside a diamond when its two half-ratios add up to one.
    const width = 316
    const height = Math.max(92, (lines.length * LINE) / (1 - 178 / width))
    return { lines, width, height }
  }
  if (node.kind === 'start') {
    return { lines: [node.text], width: 220, height: 48 }
  }
  const lines = wrap(node.text, 176)
  const height = lines.length * LINE + 22
  // An end node carries the UML bullseye underneath its box.
  return { lines, width: 204, height: height + (node.kind === 'end' ? 34 : 0) }
}

/**
 * Redraw one of dagre's lines with right angles only.
 *
 * dagre picks which column the line runs down (the points between the ends).
 * This decides where it leaves the first shape, where it changes column, and
 * where it enters the last one.
 */
function route(points, from, to, nodes) {
  const columns = points.slice(1, -1)
  const first = columns[0] ?? to
  const path = []

  const reach = Math.abs(first.x - from.x)
  const half = from.width / 2
  const side = Math.sign(first.x - from.x)
  const blocked = nodes.some(
    (n) =>
      n !== from &&
      Math.abs(n.y - from.y) < n.height / 2 &&
      side * (n.x - from.x) > 0 &&
      side * (n.x - from.x) - n.width / 2 < reach,
  )
  let x = from.x
  if (from.kind === 'decision' && reach > half - 24 && !blocked) {
    // Out of the diamond's side point, then down.
    path.push({ x: from.x + side * half, y: from.y })
    x = first.x
    path.push({ x, y: from.y })
  } else if (from.kind === 'decision') {
    // Straight down from wherever the column meets the diamond's lower edge.
    const offset = Math.min(reach, half - 24)
    x = from.x + side * offset
    path.push({ x, y: from.y + (from.height / 2) * (1 - offset / half) })
  } else {
    path.push({ x, y: from.y + from.height / 2 })
  }

  let y = from.y
  const turn = (nextX, turnY) => {
    if (Math.abs(nextX - x) > 0.5) {
      path.push({ x, y: turnY }, { x: nextX, y: turnY })
      x = nextX
    }
  }
  // How far the shapes level with a point reach above and below it.
  const halfAt = (level) =>
    Math.max(
      0,
      ...nodes.filter((n) => Math.abs(n.y - level) < 1).map((n) => n.height / 2),
    )
  for (const point of columns) {
    turn(point.x, (y + halfAt(y) + point.y - halfAt(point.y)) / 2)
    y = point.y
  }

  if (to.merge) {
    // Into the side of the merge diamond, or its top when already above it.
    const off = Math.abs(to.x - x)
    if (off > 8) {
      path.push({ x, y: to.y }, { x: to.x + Math.sign(x - to.x) * 12, y: to.y })
    } else {
      path.push({ x, y: to.y - 12 + off })
    }
    return path
  }
  const top = to.y - to.height / 2
  // Shapes side by side get their own height for the last turn, so lines bound
  // for different shapes never lie on top of each other.
  const level = nodes
    .filter((n) => Math.abs(n.y - to.y) < 1)
    .sort((a, b) => a.x - b.x)
  const turnAt =
    to.y - halfAt(to.y) - 13 - 6 * (Math.max(0, level.indexOf(to)) % 3)
  if (to.kind === 'decision') {
    turn(to.x, turnAt)
  } else {
    const room = Math.max(0, to.width / 2 - 24)
    turn(Math.min(to.x + room, Math.max(to.x - room, x)), turnAt)
  }
  path.push({ x, y: top })
  return path
}

function layoutSection(section) {
  const graph = new dagre.graphlib.Graph({ multigraph: true })
  graph.setGraph({ rankdir: 'TB', nodesep: 30, ranksep: 52, edgesep: 24 })
  graph.setDefaultEdgeLabel(() => ({}))

  const sizes = new Map(section.nodes.map((node) => [node.id, measure(node)]))
  for (const node of section.nodes) {
    const { width, height } = sizes.get(node.id)
    graph.setNode(node.id, { width, height })
  }
  const exits = section.edges.filter((edge) => edge.to === null)
  const exitId = `${section.id}.exit`
  if (exits.length > 0) {
    // More than one way out meets at a UML merge diamond.
    const size = exits.length > 1 ? 22 : 1
    graph.setNode(exitId, { width: size, height: size })
    // Holds the way out below every finished answer, so the line leaving the
    // section is routed around them.
    for (const node of section.nodes) {
      if (node.kind === 'end') graph.setEdge(node.id, exitId, { weight: 0 }, 'below')
    }
  }
  section.edges.forEach((edge, index) => {
    const lines = edge.label ? wrap(edge.label, 150) : []
    graph.setEdge(
      edge.from,
      edge.to ?? exitId,
      {
        width: lines.length ? Math.max(...lines.map((l) => l.length)) * CHAR + 12 : 0,
        height: lines.length * LINE,
        labelpos: 'c',
        // Keeps an answer next to the question that led to it.
        weight: edge.label ? 3 : 1,
      },
      String(index),
    )
  })
  dagre.layout(graph)

  const nodes = section.nodes.map((node) => {
    const { x, y } = graph.node(node.id)
    return { ...node, ...sizes.get(node.id), x, y }
  })
  const boxes = new Map(nodes.map((node) => [node.id, node]))
  const exit = exits.length
    ? { ...graph.node(exitId), merge: exits.length > 1 }
    : null
  const edges = section.edges.map((edge, index) => {
    const placed = graph.edge(edge.from, edge.to ?? exitId, String(index))
    return {
      ...edge,
      points: route(placed.points, boxes.get(edge.from), boxes.get(edge.to) ?? exit, nodes),
      lines: edge.label ? wrap(edge.label, 150) : [],
      labelAt: edge.label ? { x: placed.x, y: placed.y } : null,
    }
  })
  const { width, height } = graph.graph()
  return {
    nodes,
    edges,
    exit,
    width,
    height,
  }
}

export function layoutChart(chart) {
  const laid = chart.sections.map((section) => ({
    section,
    ...layoutSection(section),
  }))
  const width =
    Math.max(MIN_SECTION, ...laid.map((part) => part.width)) + PAD * 2
  let top = 0
  const sections = laid.map((part, index) => {
    const frame = Math.max(MIN_SECTION, part.width) + PAD * 2
    const left = (width - frame) / 2
    const dx = left + (frame - part.width) / 2
    const dy = top + HEADER
    const height = HEADER + part.height + PAD
    const shift = (p) => ({ x: p.x + dx, y: p.y + dy })
    const placed = {
      ...part.section,
      number: index + 1,
      x: left,
      y: top,
      width: frame,
      height,
      nodes: part.nodes.map((n) => ({ ...n, ...shift(n) })),
      edges: part.edges.map((e) => ({
        ...e,
        points: e.points.map(shift),
        labelAt: e.labelAt && shift(e.labelAt),
      })),
      exit: part.exit && { ...part.exit, ...shift(part.exit) },
    }
    top += height + GAP
    return placed
  })

  // Into the top of the next frame, then on from under its heading, so the
  // line never runs through the text.
  const links = sections.slice(0, -1).flatMap((section, index) => {
    const next = sections[index + 1]
    const entry = next.nodes[0]
    const from = { x: section.exit.x, y: section.exit.y }
    const bend = next.y - GAP / 2 - 4
    return [
      {
        id: `${section.id}->${next.id}`,
        points: [
          from,
          { x: from.x, y: bend },
          { x: entry.x, y: bend },
          { x: entry.x, y: next.y },
        ],
      },
      {
        id: `${next.id}.entry`,
        points: [
          { x: entry.x, y: next.y + HEADING },
          { x: entry.x, y: entry.y - entry.height / 2 },
        ],
      },
    ]
  })
  return { width, height: top - GAP, sections, links }
}

/** A path through the points with the corners eased. */
export function pathThrough(points, radius = 10) {
  const [first, ...rest] = points
  let d = `M${first.x},${first.y}`
  rest.forEach((point, index) => {
    const next = rest[index + 1]
    if (!next) {
      d += `L${point.x},${point.y}`
      return
    }
    const previous = points[index]
    const towards = (other) => {
      const length = Math.hypot(other.x - point.x, other.y - point.y) || 1
      const t = Math.min(radius, length / 2) / length
      return `${point.x + (other.x - point.x) * t},${point.y + (other.y - point.y) * t}`
    }
    d += `L${towards(previous)}Q${point.x},${point.y} ${towards(next)}`
  })
  return d
}
