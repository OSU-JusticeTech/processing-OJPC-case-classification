import { createContext, useContext, useState } from 'react'
import { login as loginRequest } from '../../api/auth.js'

const AuthContext = createContext(null)

// Who is signed in has to survive a refresh, because it is what eligibility
// overrides are recorded against: losing it mid-case turns the override
// controls off with nothing to attribute to. Same scope as the Submission
// wizard state - this tab only, cleared on sign-out.
const USER_KEY = 'ojpc.auth.user'

function storedUser() {
  try {
    return JSON.parse(sessionStorage.getItem(USER_KEY)) || null
  } catch {
    return null
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(storedUser)
  const [isAuthenticating, setIsAuthenticating] = useState(false)
  const [authError, setAuthError] = useState(null)

  async function login(email, password) {
    setIsAuthenticating(true)
    setAuthError(null)
    try {
      const result = await loginRequest(email, password)
      setUser(result.user)
      try {
        sessionStorage.setItem(USER_KEY, JSON.stringify(result.user))
      } catch {
        // Storage unavailable: the session still works, it just will not
        // survive a refresh.
      }
      return result
    } catch (err) {
      setAuthError(err.message)
      throw err
    } finally {
      setIsAuthenticating(false)
    }
  }

  function logout() {
    setUser(null)
    try {
      sessionStorage.removeItem(USER_KEY)
    } catch {
      // Nothing to clean up if storage is unavailable.
    }
  }

  const value = { user, isAuthenticating, authError, login, logout }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return ctx
}
