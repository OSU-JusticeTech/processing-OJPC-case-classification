import { InteractionRequiredAuthError } from '@azure/msal-browser'
import { classifyMicrosoftError } from '../../src/api/microsoftErrors.js'

const CORRELATION = '12345678-1234-4234-8234-123456789abc'

describe('classifyMicrosoftError', () => {
  it.each([
    ['650052', 'provision'], ['65001', 'consent'], ['65004', 'denied'],
    ['90093', 'admin'], ['90094', 'admin'], ['90095', 'admin'], ['900941', 'admin'], ['900981', 'admin'],
  ])('recognizes exact AADSTS%s from MSAL v5 errorNo', (code, kind) => {
    expect(classifyMicrosoftError({ errorNo: code, errorCode: 'access_denied', correlationId: CORRELATION })).toEqual({ kind, reference: `AADSTS${code}; correlation ${CORRELATION}` })
  })

  it.each([
    { errorNo: 650052 }, { errorCode: 'AADSTS650052' }, { subError: '650052' },
    { errorCode: 'invalid_client', errorMessage: "AADSTS650052: App 'private-app' needs a service in 'private-tenant'." },
    new Error('access_denied: AADSTS650052: provider failure'),
  ])('supports numeric, symbolic and redirect-description shapes without returning description: %j', (error) => {
    expect(classifyMicrosoftError(error)).toEqual({ kind: 'provision', reference: 'AADSTS650052' })
  })

  it('uses the structured error number before a conflicting description', () => {
    expect(classifyMicrosoftError({ errorNo: '90094', errorMessage: 'AADSTS65001: consent required' })).toEqual({ kind: 'admin', reference: 'AADSTS90094' })
  })

  it('classifies a real MSAL invalid_grant/consent_required error as consent', () => {
    const error = new InteractionRequiredAuthError('invalid_grant', CORRELATION, 'Consent required for private-resource', 'consent_required')
    expect(classifyMicrosoftError(error)).toEqual({ kind: 'consent', reference: `correlation ${CORRELATION}` })
  })

  it('gives specific provisioning and admin codes precedence over the interaction class', () => {
    const error = new InteractionRequiredAuthError('invalid_grant', CORRELATION, 'AADSTS650052: resource unavailable', 'consent_required')
    expect(classifyMicrosoftError(error).kind).toBe('provision')
    const admin = new InteractionRequiredAuthError('invalid_grant', CORRELATION, 'Private resource', 'consent_required', '', '', '', '900941')
    expect(classifyMicrosoftError(admin).kind).toBe('admin')
  })

  it.each([
    { errorCode: 'interaction_required' }, { errorCode: 'login_required' },
    { errorCode: 'invalid_grant', subError: 'basic_action' },
    { errorCode: 'invalid_grant', subError: 'additional_action' },
    { errorCode: 'invalid_grant', subError: 'user_password_expired' },
    new InteractionRequiredAuthError('invalid_grant', '', 'Additional sign-in needed'),
  ])('recognizes interaction without falsely calling it consent: %j', (error) => {
    expect(classifyMicrosoftError(error)).toEqual({ kind: 'interaction', reference: undefined })
  })

  it('distinguishes plain access denial, declined consent and actual cancellation', () => {
    expect(classifyMicrosoftError({ errorCode: 'access_denied' })).toEqual({ kind: 'denied', reference: undefined })
    expect(classifyMicrosoftError({ errorCode: 'access_denied', errorMessage: 'AADSTS65004: Back to app after admin request' })).toEqual({ kind: 'denied', reference: 'AADSTS65004' })
    expect(classifyMicrosoftError({ errorCode: 'user_cancelled' })).toEqual({ kind: 'cancelled', reference: undefined })
  })

  it.each(['900942', '9009410', '650010', '50011', '999999'])('does not infer meaning or expose unknown numeric code %s', (code) => {
    expect(classifyMicrosoftError({ errorNo: code, errorMessage: `AADSTS${code}: private-data` })).toEqual({ kind: 'unknown', reference: undefined })
  })

  it.each([null, undefined, {}, 'secret-token', 123, { errorCode: 'network_error', errorMessage: 'private-client@example.invalid' }])('handles unknown errors without copying their content: %j', (error) => {
    expect(classifyMicrosoftError(error)).toEqual({ kind: 'unknown', reference: undefined })
  })

  it.each([
    'not-a-uuid', `${CORRELATION} secret-token`, `<script>${CORRELATION}</script>`,
    `https://private.example/${CORRELATION}`, 123,
  ])('does not expose an invalid correlation reference: %j', (correlationId) => {
    const error = { errorNo: '65001', correlationId, errorMessage: `private-client@example.invalid token=secret ${CORRELATION}` }
    expect(classifyMicrosoftError(error)).toEqual({ kind: 'consent', reference: 'AADSTS65001' })
  })

  it('returns only a normalized correlation UUID when no known AADSTS number exists', () => {
    expect(classifyMicrosoftError({ errorCode: 'private_error', correlationId: CORRELATION.toUpperCase(), errorMessage: 'client-secret=private' })).toEqual({ kind: 'unknown', reference: `correlation ${CORRELATION}` })
  })
})
