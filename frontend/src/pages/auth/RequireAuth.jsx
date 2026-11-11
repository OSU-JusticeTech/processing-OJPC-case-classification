import { useEffect } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from './AuthContext.jsx'

export default function RequireAuth({ service }) {
  const { status, user, authorization, epoch, client, authError } = useAuth()
  const location = useLocation()
  useEffect(() => {
    if (status === 'signedIn') client.authorize(service).catch(() => {})
  }, [client, service, user?.tid, user?.oid, epoch, status])
  if (status === 'initializing') return <p role="status">Checking Microsoft sign-in…</p>
  if (status === 'restricted') return <Navigate to="/access-restricted" replace />
  if (status !== 'signedIn') return <Navigate to="/login" state={{ returnTo: location.pathname }} replace />
  if (authorization[service] === 'error') return <main>
    <p role="alert">{authError}</p>
    <button onClick={() => client.authorize(service, true).catch(() => {})}>Retry access check</button>
    <button onClick={() => client.logout()}>Sign out</button>
  </main>
  if (authorization[service] !== 'approved') return <p role="status">Checking application access…</p>
  return <Outlet />
}
