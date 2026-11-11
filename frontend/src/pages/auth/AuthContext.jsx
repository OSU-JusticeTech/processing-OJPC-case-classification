import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import { authClient } from '../../api/auth.js'

const AuthContext = createContext(null)

export function AuthProvider({ children, client = authClient }) {
  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot)
  useEffect(() => {
    const stopListening = client.listen()
    client.initialize()
    return stopListening
  }, [client])
  return <AuthContext.Provider value={{ ...snapshot, client, login: client.login, logout: client.logout }}>
    {children}
  </AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within an AuthProvider')
  return context
}
