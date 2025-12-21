import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { readStoredAuth, writeStoredAuth } from '../api/client'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => readStoredAuth())

  const setSession = useCallback((userData) => {
    writeStoredAuth(userData)
    setUser(userData)
  }, [])

  const logout = useCallback(() => {
    writeStoredAuth(null)
    setUser(null)
  }, [])

  useEffect(() => {
    const onUnauthorized = () => setUser(null)
    window.addEventListener('synapse:unauthorized', onUnauthorized)
    return () => window.removeEventListener('synapse:unauthorized', onUnauthorized)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        user,
        token: user?.token || null,
        isAuthenticated: Boolean(user?.token),
        setSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider')
  }
  return ctx
}
