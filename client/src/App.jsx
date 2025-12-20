import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'

function PlaceholderPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[#FFFDFB] text-slate-900">
      <div className="text-center space-y-2">
        <h1 className="text-3xl font-bold">Synapse</h1>
        <p className="text-slate-500">Collaborative coding workspace initializing…</p>
      </div>
    </main>
  )
}

function App() {
  return (
    <Router>
      <Toaster position="top-center" />
      <Routes>
        <Route path="/" element={<PlaceholderPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  )
}

export default App
