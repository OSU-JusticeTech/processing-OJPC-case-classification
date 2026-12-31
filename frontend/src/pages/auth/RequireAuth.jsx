import { useEffect } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from './AuthContext.jsx'
import DisclaimerModal from './DisclaimerModal.jsx'
import './LoginScreen.css'

export default function RequireAuth({ service }) {
  const { status, user, authorization, epoch, client, authError, consentService, restrictedService, disclaimerAccepted } = useAuth()
  const location = useLocation()
  // An outstanding approval for one API must not block checking the other API.
  const blockedService = consentService || restrictedService
  const checkOtherApi = Boolean(user && blockedService && blockedService !== service)
  const shouldCheck = status === 'signedIn' || checkOtherApi
  useEffect(() => {
    if (shouldCheck) client.authorize(service).catch(() => {})
  }, [client, service, user?.tid, user?.oid, epoch, shouldCheck])
  if (status === 'initializing') return <p role="status">Checking Microsoft sign-in…</p>
  if (status === 'restricted' && !checkOtherApi) return <Navigate to="/access-restricted" state={{ service, returnTo: location.pathname }} replace />
  if (!shouldCheck) return <Navigate to="/login" state={{ returnTo: location.pathname }} replace />
  if (authorization[service] === 'error') return <main>
    <p role="alert">{authError}</p>
    <button onClick={() => client.authorize(service, true).catch(() => {})}>Retry access check</button>
    <button onClick={() => client.logout()}>Sign out</button>
  </main>
  if (status !== 'signedIn' || authorization[service] !== 'approved') return <p role="status">Checking application access…</p>
  // After sign-in, nothing opens until the disclaimer is accepted, whichever
  // page the user was heading for.
  if (!disclaimerAccepted) return <DisclaimerModal onAgree={() => client.acceptDisclaimer()} />
  return <Outlet />
}
