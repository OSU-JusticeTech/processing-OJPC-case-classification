import { Navigate, useLocation } from 'react-router-dom'
import { safeReturnTo } from '../../api/auth.js'
import { useAuth } from './AuthContext.jsx'
import './LoginScreen.css'

export default function LoginScreen() {
  const { status, mode, devProfiles, isAuthenticating, authError, login, client } = useAuth()
  const location = useLocation()
  const target = safeReturnTo(location.state?.returnTo || client.returnTo())
  if (status === 'restricted') return <Navigate to="/access-restricted" replace />
  if (status === 'signedIn') return <Navigate to={target} replace />
  const pending = status === 'initializing' || isAuthenticating
  return <div className="login-page"><div className="login-card">
    <div className="login-brand"><div className="login-logo" aria-hidden="true" />
      <h1>OJPC</h1><p className="login-subtitle">Application Prep Tool</p>
    </div>
    <div className="login-form">
      {mode === 'dev' ? <><h2>Developer Login</h2><p>Choose a synthetic profile. This local session lasts 15 minutes and ends when the page reloads. Use synthetic data only.</p></> : <p>Use your OJPC or OSU organizational account.</p>}
      {authError && <p className="login-error" role="alert">{authError}</p>}
      {mode === 'dev' ? devProfiles.map((profile) => <button key={profile.id} type="button" disabled={pending} onClick={() => client.loginDev(profile.id, target)}>
        {pending ? 'Signing in…' : profile.name}
      </button>) : <button type="button" disabled={pending || status === 'configurationError'} onClick={() => login(target)}>
        {pending ? 'Signing in…' : 'Sign in with Microsoft'}
      </button>}
    </div>
    <p className="login-footer">{mode === 'dev' ? 'Developer profiles are fictional. They do not sign in to Microsoft or grant access to production client records.' : 'Access is available to users in the OJPC and OSU Microsoft organizations. Personal Microsoft accounts and other organizations are not supported.'}</p>
  </div></div>
}

export function AuthCallback() {
  const { status, client } = useAuth()
  if (status === 'initializing') return <p role="status">Completing Microsoft sign-in…</p>
  if (status === 'restricted') return <Navigate to="/access-restricted" replace />
  return <Navigate to={status === 'signedIn' ? client.returnTo() : '/login'} replace />
}

export function AccessRestricted() {
  const { logout, mode, status } = useAuth()
  if (mode === 'dev' && status === 'signedOut') return <Navigate to="/login" replace />
  return <div className="login-page"><main className="login-card">
    <h1>Access restricted</h1>
    {mode === 'dev' ? <p>This synthetic profile does not have permission for that operation. The OSU developer profile can edit Law Rules; the OJPC staff profile can read them.</p> : <>
      <p>This account could not access the application. Sign in with an OJPC or OSU organizational account.</p>
      <p>If you already use one of these organizations, contact your administrator to check the application's Microsoft API permissions.</p>
    </>}
    <button onClick={() => logout()}>{mode === 'dev' ? 'Return to developer login' : 'Sign out of Microsoft'}</button>
    <p>Sign out to return to login and choose a different {mode === 'dev' ? 'synthetic profile' : 'account'}.</p>
  </main></div>
}
