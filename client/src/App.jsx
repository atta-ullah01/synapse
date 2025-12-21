import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { AuthProvider, useAuth } from './context/AuthContext'
import Auth from './pages/Auth'

function RequireAuth({ children }) {
  const { isAuthenticated } = useAuth()
  const location = useLocation()
  if (!isAuthenticated) {
    return <Navigate to="/" replace state={{ from: location.pathname }} />
  }
  return children
}

function DashboardPlaceholder() {
  const { user, logout } = useAuth()
  return (
    <main className="p-8">
      <h1 className="text-2xl font-bold">Dashboard ({user?.username})</h1>
      <button onClick={logout} className="mt-4 px-4 py-2 bg-slate-900 text-white rounded-lg">
        Logout
      </button>
    </main>
  )
}

function EditorPlaceholder() {
  return <main className="p-8">Editor loading…</main>
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Auth />} />
      <Route
        path="/dashboard"
        element={
          <RequireAuth>
            <DashboardPlaceholder />
          </RequireAuth>
        }
      />
      <Route path="/editor/:roomId" element={<EditorPlaceholder />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function App() {
  return (
    <AuthProvider>
      <Router>
        <Toaster position="top-center" />
        <AppRoutes />
      </Router>
    </AuthProvider>
  )
}

export default App
