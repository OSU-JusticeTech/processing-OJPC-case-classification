// /api/auth/* does not match the dev proxy's /api/processing rule, so it
// routes to the Submission API like /api/upload and /api/forms do. Revisit
// when real sign-in lands: PR #17 put auth on both APIs.
import { SUBMISSION_API_URL as API_URL } from './baseUrls.js'

// Stub until POST /api/auth/login is implemented
export async function login(email, password) {
  await new Promise((resolve) => setTimeout(resolve, 600))

  if (!email || !password) {
    throw new Error('Email and password are required.')
  }

  return {
    token: 'stub-token',
    user: { email },
  }

  // TODO: swap in the fetch for actual login when backend is ready
  // const response = await fetch(`${API_URL}/api/auth/login`, {
  //   method: 'POST',
  //   headers: { 'Content-Type': 'application/json' },
  //   body: JSON.stringify({ email, password }),
  // })
  //
  // if (!response.ok) {
  //   const err = await response.json().catch(() => ({}))
  //   throw new Error(err.message || 'Invalid email or password.')
  // }
  //
  // return response.json()
}
