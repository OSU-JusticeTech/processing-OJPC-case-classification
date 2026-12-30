import { useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { safeReturnTo } from '../../api/auth.js'
import { useAuth } from './AuthContext.jsx'
import DisclaimerModal from './DisclaimerModal.jsx'
import './LoginScreen.css'

const ROLE_LABEL = { staff: 'Staff', attorney: 'Attorney', rule_editor: 'Rule editor', admin: 'Admin' }

export default function LoginScreen() {
  const { status, mode, devProfiles, isAuthenticating, authError, login, client, logout, user, consentService, consentKind } = useAuth()
  const location = useLocation()
  const [checkingAccess, setCheckingAccess] = useState(false)
  const [retryError, setRetryError] = useState(null)
  const [profileId, setProfileId] = useState('osu-developer')
  const target = safeReturnTo(location.state?.returnTo || client.returnTo())
  if (status === 'restricted') return <Navigate to="/access-restricted" replace />
  if (status === 'signedIn') return <Navigate to={target} replace />
  const pending = status === 'initializing' || isAuthenticating || checkingAccess
  const developerProfile = mode === 'dev' && devProfiles.find((profile) => profile.id === profileId)
  const apiName = consentService === 'submission' ? 'Submission' : 'Processing'
  const displayedError = authError || (status === 'interactionRequired' ? retryError : null)
  const canContinue = ['provision', 'consent', 'interaction'].includes(consentKind)
  async function retryAccess() {
    if (pending || !['processing', 'submission'].includes(consentService)) return
    setCheckingAccess(true)
    setRetryError(null)
    try { await client.authorize(consentService, true) }
    catch { setRetryError('The API access check could not finish. Try again or contact your administrator.') }
    finally { setCheckingAccess(false) }
  }
  async function continueWithMicrosoft() {
    setRetryError(null)
    try { await client.continueWithMicrosoft(target) }
    catch { setRetryError('Microsoft could not complete this step. Try again or contact your administrator.') }
  }
  return <div className="login-page"><div className="login-card">
    <div className="login-brand"><div className="login-logo" aria-hidden="true" />
      <h1>OJPC</h1><p className="login-subtitle">Application Prep Tool</p>
    </div>
    <div className="login-form">
      {mode === 'dev' ? <>
        <h2>Developer Login</h2>
        <p>Test Processing, Submission, and Law Rules drafts with synthetic data on this computer.</p>
      </> :
        status === 'interactionRequired' ? <>
          <h2>{apiName} API access</h2>
          <p>You are signed in as {user?.name || user?.email || 'a Microsoft user'}{user?.name && user?.email && user.email !== user.name ? ` (${user.email})` : ''}.</p>
        </> :
          <p>Sign in with a personal, work, or school Microsoft account.</p>}
      {displayedError && <p className="login-error" role="alert">{displayedError}</p>}
      {mode === 'dev' && devProfiles.length > 0 && <>
        <label htmlFor="dev-role">Role to test</label>
        <select id="dev-role" value={profileId} disabled={pending} onChange={(event) => setProfileId(event.target.value)}>
          {devProfiles.map((profile) => <option key={profile.id} value={profile.id}>{ROLE_LABEL[profile.role]}</option>)}
        </select>
      </>}
      {mode === 'dev' ? <button type="button" disabled={pending || status !== 'signedOut' || !developerProfile}
        onClick={() => client.loginDev(developerProfile.id, target)}>
        {pending ? 'Signing in…' : 'Continue in Developer Mode'}
      </button> : status === 'interactionRequired' ? <>
        {canContinue && <button type="button" disabled={pending} onClick={continueWithMicrosoft}>
          {isAuthenticating ? 'Continuing…' : consentKind === 'provision' ? `Set up ${apiName} API` : 'Continue with Microsoft'}
        </button>}
        <button type="button" disabled={pending || !['processing', 'submission'].includes(consentService)} onClick={retryAccess}>
          {checkingAccess ? 'Checking API access…' : 'Check API access again'}
        </button>
        <button type="button" onClick={() => logout()}>Sign out of Microsoft</button>
      </> : <button type="button" disabled={pending || status === 'configurationError'} onClick={() => login(target)}>
        {pending ? 'Signing in…' : 'Sign in with Microsoft'}
      </button>}
    </div>
    <p className="login-footer">{mode === 'dev' ? 'This local session lasts 15 minutes and ends when you reload the page.' : 'Microsoft sign-in verifies who you are. Each application service separately checks whether you are approved to access client data.'}</p>
  </div></div>
}

export function AuthCallback() {
  const { status, client } = useAuth()
  if (status === 'initializing') return <p role="status">Completing Microsoft sign-in…</p>
  if (status === 'restricted') return <Navigate to="/access-restricted" replace />
  return <Navigate to={status === 'signedIn' ? client.returnTo() : '/login'} replace />
}

export function AccessRestricted() {
  const { logout, mode, status, user, client, restrictedService } = useAuth()
  const location = useLocation()
  const [identity, setIdentity] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const service = restrictedService || location.state?.service || 'processing'
  const target = safeReturnTo(location.state?.returnTo || client.returnTo())
  if (status === 'initializing') return <p role="status">Checking Microsoft sign-in…</p>
  if (['signedOut', 'interactionRequired', 'configurationError'].includes(status)) return <Navigate to="/login" state={{ returnTo: target }} replace />
  if (status === 'signedIn') return <Navigate to={target} replace />
  async function showIdentity() {
    setBusy(true)
    setError(null)
    setIdentity(null)
    try { setIdentity(await client.identify(service)) }
    catch (error) { setError(error.message || 'The service could not verify your identity.') }
    finally { setBusy(false) }
  }
  async function retryAccess() {
    setBusy(true)
    setError(null)
    try { await client.authorize(service, true) }
    catch (error) { setError(error.message || 'The access check could not finish.') }
    finally { setBusy(false) }
  }
  return <div className="login-page"><main className="login-card">
    <h1>Access restricted</h1>
    {mode === 'dev' ? <p>This operation is restricted in Developer Mode.</p> : <>
      <p>You are signed in to Microsoft{user?.name ? ` as ${user.name}` : ''}, but the {service === 'processing' ? 'Processing' : 'Submission'} service has not granted application access.</p>
      <p>Ask a project administrator to give your account a role in the {service === 'processing' ? 'Processing' : 'Submission'} API, or to check this API's Microsoft permission.</p>
      <button type="button" disabled={busy || !user} onClick={showIdentity}>{busy ? 'Checking…' : 'Show my verified Microsoft identity'}</button>
      {identity && <section className="verified-identity" aria-label="Verified Microsoft identity">
        <p>Verified by the {service === 'processing' ? 'Processing' : 'Submission'} API:</p>
        <dl><dt>Tenant ID (tid)</dt><dd><code>{identity.tid}</code></dd><dt>User Object ID (oid)</dt><dd><code>{identity.oid}</code></dd></dl>
        <p>Share these IDs with a project administrator. Showing them does not enroll you or grant access to client data.</p>
      </section>}
      {error && <p role="alert" className="login-error">{error}</p>}
      <button type="button" disabled={busy || !user} onClick={retryAccess}>Check application access again</button>
    </>}
    <button onClick={() => logout()}>{mode === 'dev' ? 'Return to developer login' : 'Sign out of Microsoft'}</button>
    {mode !== 'dev' && <p>Sign out to return to login and choose a different account.</p>}
  </main></div>
}
