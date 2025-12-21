import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Code2, ArrowRight, User, Mail, Lock } from 'lucide-react'
import toast from 'react-hot-toast'
import { apiClient, extractApiError } from '../api/client'
import { useAuth } from '../context/AuthContext'

export default function Auth() {
  const [isLogin, setIsLogin] = useState(true)
  const [loading, setLoading] = useState(false)
  const [formError, setFormError] = useState('')
  const [formData, setFormData] = useState({ username: '', email: '', password: '' })
  const { setSession } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const redirectTo = location.state?.from || '/dashboard'

  const handleSubmit = async (e) => {
    e.preventDefault()
    setFormError('')
    setLoading(true)

    try {
      const endpoint = isLogin ? '/api/auth/login' : '/api/auth/signup'
      const payload = isLogin
        ? { email: formData.email.trim(), password: formData.password }
        : {
            username: formData.username.trim(),
            email: formData.email.trim(),
            password: formData.password,
          }

      const { data } = await apiClient.post(endpoint, payload)
      setSession(data)
      toast.success(isLogin ? 'Welcome back!' : 'Account created successfully')
      navigate(redirectTo, { replace: true })
    } catch (err) {
      const message = extractApiError(err, 'Authentication failed')
      setFormError(message)
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#FFFDFB] p-6">
      <div className="w-full max-w-5xl bg-white rounded-4xl shadow-2xl shadow-slate-200/60 overflow-hidden grid grid-cols-1 md:grid-cols-2 border border-slate-100">
        <div className="bg-synapse-dark p-10 md:p-14 text-white flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-10">
              <div className="w-10 h-10 bg-white/10 rounded-xl flex items-center justify-center backdrop-blur-md">
                <Code2 className="w-6 h-6 text-[#FF8A4C]" />
              </div>
              <span className="text-xl font-bold tracking-tight">Synapse</span>
            </div>

            <h1 className="text-4xl font-semibold leading-tight mb-6">
              Code together in <span className="text-[#FF8A4C]">real time.</span>
            </h1>
            <p className="text-slate-400 text-lg leading-relaxed">
              CRDT conflict-free editing backed by PostgreSQL WAL checkpoints, Redis sync & rate
              limiting, and hardened container execution.
            </p>
          </div>

          <div className="pt-8 border-t border-white/10 mt-10 flex items-center justify-between text-xs text-slate-400">
            <span>Postgres + Redis + Yjs CRDT</span>
            <span>Container-Isolated Execution</span>
          </div>
        </div>

        <div className="p-10 md:p-14 flex flex-col justify-center">
          <div className="mb-8">
            <h2 className="text-3xl font-bold text-slate-900 mb-2">
              {isLogin ? 'Sign in' : 'Create account'}
            </h2>
            <p className="text-slate-500">
              {isLogin ? 'Access your collaborative coding rooms' : 'Start pair programming cleanly'}
            </p>
          </div>

          {formError && (
            <div
              role="alert"
              className="mb-5 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700"
            >
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {!isLogin && (
              <div>
                <label htmlFor="auth-username" className="sr-only">
                  Username
                </label>
                <div className="relative">
                  <User className="w-5 h-5 text-slate-400 absolute left-4 top-3.5" />
                  <input
                    id="auth-username"
                    type="text"
                    required
                    minLength={3}
                    maxLength={30}
                    pattern="^[a-zA-Z0-9_-]+$"
                    title="Letters, numbers, underscores, and hyphens only (3-30 chars)"
                    placeholder="Username"
                    value={formData.username}
                    onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                    className="w-full pl-12 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-synapse-dark focus:bg-white transition-all"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="sr-only">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-5 h-5 text-slate-400 absolute left-4 top-3.5" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  placeholder="Email Address"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full pl-12 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-synapse-dark focus:bg-white transition-all"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="sr-only">
                Password
              </label>
              <div className="relative">
                <Lock className="w-5 h-5 text-slate-400 absolute left-4 top-3.5" />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  placeholder="Password (min 6 characters)"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className="w-full pl-12 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-synapse-dark focus:bg-white transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 bg-synapse-dark text-white rounded-xl font-medium hover:bg-slate-800 disabled:opacity-60 transition-all flex items-center justify-center gap-2 group mt-4 cursor-pointer"
            >
              <span>{loading ? 'Please wait...' : isLogin ? 'Sign In' : 'Create Account'}</span>
              {!loading && (
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              )}
            </button>
          </form>

          <p className="mt-8 text-center text-sm text-slate-500">
            {isLogin ? "Don't have an account? " : 'Already have an account? '}
            <button
              type="button"
              onClick={() => {
                setIsLogin(!isLogin)
                setFormError('')
              }}
              className="text-synapse-dark font-semibold hover:underline cursor-pointer"
            >
              {isLogin ? 'Sign Up' : 'Sign In'}
            </button>
          </p>
        </div>
      </div>
    </div>
  )
}
