import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import Dashboard from '../pages/Dashboard'
import { AuthProvider } from '../context/AuthContext'
import { apiClient } from '../api/client'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})

function renderDashboard() {
  localStorage.setItem(
    'userInfo',
    JSON.stringify({ _id: 'u1', username: 'alice', email: 'alice@synapse.dev', token: 'tok' }),
  )
  return render(
    <AuthProvider>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('Dashboard workspace view', () => {
  it('displays real collaborator counts, role/visibility badges, filtering, and delete confirmation', async () => {
    const user = userEvent.setup()
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: [
        {
          _id: 'r1',
          roomId: 'room1111',
          name: 'graph-traversal',
          role: 'owner',
          visibility: 'private',
          collaboratorCount: 3,
          files: [{ name: 'main.cpp', language: 'cpp' }],
        },
        {
          _id: 'r2',
          roomId: 'room2222',
          name: 'python-review',
          role: 'viewer',
          visibility: 'link-view',
          collaboratorCount: 2,
          files: [{ name: 'main.py', language: 'python' }],
        },
      ],
    })
    vi.spyOn(apiClient, 'delete').mockResolvedValueOnce({ data: { deleted: true } })

    renderDashboard()

    expect(await screen.findByText('graph-traversal')).toBeInTheDocument()
    expect(screen.getByText('3 members')).toBeInTheDocument()
    expect(screen.getByText('Link View')).toBeInTheDocument()
    expect(screen.getByText('2 members')).toBeInTheDocument()

    await user.type(screen.getByLabelText(/search rooms/i), 'python')
    expect(screen.queryByText('graph-traversal')).not.toBeInTheDocument()
    expect(screen.getByText('python-review')).toBeInTheDocument()

    await user.clear(screen.getByLabelText(/search rooms/i))
    expect(screen.getByText('graph-traversal')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /delete graph-traversal/i }))
    expect(screen.getByText(/delete workspace\?/i)).toBeVisible()
    await user.click(screen.getByRole('button', { name: /delete room/i }))

    await waitFor(() => {
      expect(apiClient.delete).toHaveBeenCalledWith('/api/rooms/room1111')
    })
  })
})
