import { authorizedFetch } from './auth.js'
import { readError } from './processing.js'
import { PROCESSING_API_URL as API_URL } from './baseUrls.js'

const BASE = `${API_URL}/api/processing/rulesets`

async function send(url, { method = 'GET', body } = {}) {
  const response = await authorizedFetch('processing', url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })

  if (!response.ok) {
    const error = new Error(await readError(response))
    // 409 means the ruleset is not writable, not that the edit was wrong. The
    // screen shows the two differently: one is "start a draft", the other is
    // "fix this field".
    error.status = response.status
    throw error
  }

  return response.json()
}

/**
 * Every ruleset, plus the vocabularies the edit forms need.
 *
 * Degrees, flags, remedies and levels come from the server because each one
 * mirrors a CHECK constraint in rules_schema.sql. A copy of those lists here
 * would drift from the schema, and the drift would only surface as a failed
 * save.
 */
export async function listRulesets() {
  return send(BASE)
}

export async function fetchRuleset(version) {
  return send(`${BASE}/${encodeURIComponent(version)}`)
}

/** The ruleset, plus its decision logic drawn as a chart for each remedy. */
export async function fetchFlowchart(version) {
  return send(`${BASE}/${encodeURIComponent(version)}/flowchart`)
}

/**
 * Copy a ruleset into a draft that can be edited.
 *
 * A draft is the only writable status. A published ruleset is fixed so that
 * answers already given stay reproducible, and the seeded one is reloaded
 * from its JSON file on every restart, so an edit to it would vanish.
 */
export async function createDraft({
  sourceVersion,
  newVersion,
  effectiveFrom,
  sourceCitation = null,
  notes = null,
}) {
  return send(BASE, {
    method: 'POST',
    body: {
      source_version: sourceVersion,
      new_version: newVersion,
      effective_from: effectiveFrom,
      source_citation: sourceCitation,
      notes,
    },
  })
}

export async function updateRulesetMeta(version, fields) {
  return send(`${BASE}/${encodeURIComponent(version)}`, {
    method: 'PATCH',
    body: fields,
  })
}

export async function discardDraft(version) {
  return send(`${BASE}/${encodeURIComponent(version)}`, { method: 'DELETE' })
}

/**
 * Set the degree a draft assigns one statute.
 *
 * `degree: null` is a real value meaning the statute has not been read yet,
 * which is not the same as 'unclassified' (read, and fixes no degree), so it
 * is always sent rather than omitted.
 */
export async function setOffenseDegree(version, { section, subsection = '', degree, degreeCitation = null, degreeNote = null }) {
  return send(`${BASE}/${encodeURIComponent(version)}/degree`, {
    method: 'PUT',
    body: {
      section,
      subsection,
      degree: degree || null,
      degree_citation: degreeCitation,
      degree_note: degreeNote,
    },
  })
}

/** `present: false` removes the flag, which asserts the opposite of adding it. */
export async function setOffenseFlag(version, { section, subsection = '', flag, present, needsFactCheck = false, note = null }) {
  return send(`${BASE}/${encodeURIComponent(version)}/flag`, {
    method: 'PUT',
    body: {
      section,
      subsection,
      flag,
      present,
      needs_fact_check: needsFactCheck,
      note,
    },
  })
}

export async function setWaitingPeriod(version, { remedy, level, months, measuredFrom = 'discharge', citation = null }) {
  return send(`${BASE}/${encodeURIComponent(version)}/waiting-period`, {
    method: 'PUT',
    body: { remedy, level, months, measured_from: measuredFrom, citation },
  })
}

export async function downloadSeedFile(version) {
  const response = await authorizedFetch('processing', `${BASE}/${encodeURIComponent(version)}/export`)
  if (!response.ok) throw new Error(await readError(response))
  return response.blob()
}

const REQUESTS = `${API_URL}/api/processing/rule-requests`

/** Every rule change request, the ones holding results first. */
export async function listRuleRequests() {
  return (await send(REQUESTS)).requests || []
}

/**
 * Question one rule. Results that use it are on hold until it is reviewed.
 *
 * `target` is `{ kind: 'offense', section, subsection }` or
 * `{ kind: 'waiting_period', remedy, level }`. The server records who asked.
 */
export async function requestRuleChange(target, description) {
  return (await send(REQUESTS, { method: 'POST', body: { ...target, description } })).requests
}

export async function reviewRuleRequest(id, { decision, note }) {
  return (await send(`${REQUESTS}/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body: { decision, note },
  })).requests
}
