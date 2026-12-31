import { InteractionRequiredAuthError } from '@azure/msal-browser'

// Exact codes only: similarly prefixed numbers can have different meanings.
// https://learn.microsoft.com/entra/identity-platform/reference-error-codes
// https://learn.microsoft.com/entra/identity/enterprise-apps/application-sign-in-unexpected-user-consent-error
const SERVER_KINDS = new Map([
  ['650052', 'provision'],
  ['65001', 'consent'],
  // Also returned by "Back to app" after requesting admin approval. This does
  // not prove the user cancelled or personally declined the permission.
  ['65004', 'denied'],
  ['90093', 'admin'],
  ['90094', 'admin'],
  ['90095', 'admin'],
  ['900941', 'admin'],
  ['900981', 'admin'],
])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const INTERACTION_ERRORS = new Set([
  'interaction_required', 'login_required', 'bad_token', 'ui_not_allowed',
  'interrupted_user', 'message_only', 'additional_action', 'basic_action', 'user_password_expired',
])
const symbolicCode = (value) => typeof value === 'string' ? value.trim().toLowerCase() : ''

export function classifyMicrosoftError(error) {
  // MSAL v5 exposes errorNo separately, but redirect responses may only carry
  // the AADSTS number in errorMessage. Extract known numbers; never return text.
  let serverCode
  for (const value of [error?.errorNo, error?.errorCode, error?.subError]) {
    if (typeof value !== 'string' && typeof value !== 'number') continue
    const match = /^(?:AADSTS)?(\d+)$/.exec(String(value).trim().toUpperCase())
    if (match && SERVER_KINDS.has(match[1])) { serverCode = match[1]; break }
  }
  if (!serverCode) {
    for (const message of [error?.errorMessage, error?.message]) {
      if (typeof message !== 'string') continue
      const match = [...message.matchAll(/\bAADSTS(\d+)\b/gi)].find((candidate) => SERVER_KINDS.has(candidate[1]))
      if (match) { serverCode = match[1]; break }
    }
  }
  const correlation = typeof error?.correlationId === 'string' && UUID.test(error.correlationId)
    ? error.correlationId.toLowerCase() : undefined
  const reference = [serverCode && `AADSTS${serverCode}`, correlation && `correlation ${correlation}`].filter(Boolean).join('; ') || undefined
  const code = symbolicCode(error?.errorCode)
  const subCode = symbolicCode(error?.subError)
  let kind = SERVER_KINDS.get(serverCode)
  if (!kind) {
    if (code === 'user_cancelled') kind = 'cancelled'
    else if (code === 'consent_required' || subCode === 'consent_required') kind = 'consent'
    else if (error instanceof InteractionRequiredAuthError || INTERACTION_ERRORS.has(code) || INTERACTION_ERRORS.has(subCode)) kind = 'interaction'
    else if (code === 'access_denied') kind = 'denied'
    else kind = 'unknown'
  }
  return { kind, reference }
}
