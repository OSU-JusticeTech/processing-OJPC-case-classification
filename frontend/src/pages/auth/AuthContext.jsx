import { createContext, useContext, useState } from 'react'
import { login as loginRequest } from '../../api/auth.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [isAuthenticating, setIsAuthenticating] = useState(false)
  const [authError, setAuthError] = useState(null)

  async function login(email, password) {
    setIsAuthenticating(true)
    setAuthError(null)
    try {
      const result = await loginRequest(email, password)
      setUser(result.user)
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
