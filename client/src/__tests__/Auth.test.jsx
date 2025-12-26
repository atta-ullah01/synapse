import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import Auth from '../pages/Auth'
import { AuthProvider } from '../context/AuthContext'
import { apiClient } from '../api/client'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})

describe('Auth page', () => {
  it('logs in user, persists session, and navigates to dashboard', async () => {
    const user = userEvent.setup()
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        _id: 'u1',
        username: 'attaullah',
        email: 'atta@example.com',
        token: 'jwt-token-123',
      },
    })

    render(
      <AuthProvider>
        <MemoryRouter>
          <Auth />
        </MemoryRouter>
      </AuthProvider>,
    )

    await user.type(screen.getByPlaceholderText('Email Address'), 'atta@example.com')
    await user.type(screen.getByPlaceholderText('Password (min 6 characters)'), 'password123')
    await user.click(screen.getByRole('button', { name: /sign in/i }))

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/api/auth/login', {
        email: 'atta@example.com',
        password: 'password123',
      })
      expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true })
    })

    const stored = JSON.parse(localStorage.getItem('userInfo'))
    expect(stored.token).toBe('jwt-token-123')
  })

  it('toggles cleanly to signup mode and renders API validation errors', async () => {
    const user = userEvent.setup()
    vi.spyOn(apiClient, 'post').mockRejectedValueOnce({
      response: { data: { error: { message: 'An account with that email already exists' } } },
    })

    render(
      <AuthProvider>
        <MemoryRouter>
          <Auth />
        </MemoryRouter>
      </AuthProvider>,
    )

    await user.click(screen.getByRole('button', { name: /sign up/i }))
    await user.type(screen.getByPlaceholderText('Username'), 'newuser')
    await user.type(screen.getByPlaceholderText('Email Address'), 'dup@example.com')
    await user.type(screen.getByPlaceholderText('Password (min 6 characters)'), 'password123')
    await user.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/already exists/i)
  })
})
