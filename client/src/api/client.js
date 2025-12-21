import axios from 'axios'

export const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000'
export const STORAGE_KEY = 'userInfo'

export function readStoredAuth() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    localStorage.removeItem(STORAGE_KEY)
    return null
  }
}

export function writeStoredAuth(userInfo) {
  if (!userInfo) {
    localStorage.removeItem(STORAGE_KEY)
    return
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(userInfo))
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
})

apiClient.interceptors.request.use((config) => {
  const userInfo = readStoredAuth()
  if (userInfo?.token) {
    config.headers.Authorization = `Bearer ${userInfo.token}`
  }
  return config
})

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401) {
      const reqUrl = error.config?.url || ''
      if (!reqUrl.includes('/api/auth/login') && !reqUrl.includes('/api/auth/signup')) {
        writeStoredAuth(null)
        window.dispatchEvent(new CustomEvent('synapse:unauthorized'))
      }
    }
    return Promise.reject(error)
  },
)

export function extractApiError(err, fallback = 'Something went wrong') {
  return (
    err?.response?.data?.error?.message ||
    err?.response?.data?.message ||
    err?.message ||
    fallback
  )
}
