import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import EditorPage from '../pages/EditorPage'
import { AuthProvider } from '../context/AuthContext'
import { apiClient } from '../api/client'

vi.mock('@monaco-editor/react', () => ({
  default: ({ defaultValue, options }) => (
    <textarea
      data-testid="monaco-mock"
      readOnly={options?.readOnly}
      defaultValue={defaultValue}
    />
  ),
}))

const mockGetLiveFileContent = vi.fn()
vi.mock('../hooks/useCollaborativeRoom', () => ({
  useCollaborativeRoom: () => ({
    synced: true,
    status: 'connected',
    collaborators: [{ clientId: 1, name: 'alice', color: '#FF8A4C', isSelf: true }],
    bindMonacoEditor: vi.fn(),
    getLiveFileContent: mockGetLiveFileContent,
  }),
}))

function renderEditor() {
  localStorage.setItem(
    'userInfo',
    JSON.stringify({ _id: 'u1', username: 'alice', email: 'alice@synapse.dev', token: 'tok' }),
  )
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/editor/room-live']}>
        <Routes>
          <Route path="/editor/:roomId" element={<EditorPage />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('EditorPage IDE behavior', () => {
  it('executes live CRDT buffer, renders structured output, and updates Run History', async () => {
    const user = userEvent.setup()
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url.endsWith('/executions')) {
        return { data: [] }
      }
      return {
        data: {
          roomId: 'room-live',
          name: 'Algo Pair',
          role: 'editor',
          visibility: 'private',
          revision: 4,
          collaboratorCount: 1,
          files: [{ name: 'solver.py', language: 'python', content: 'print("stale")' }],
        },
      }
    })

    mockGetLiveFileContent.mockReturnValue('print("live-crdt\\nok")')
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        id: 'exec-1',
        driver: 'docker',
        language: 'python',
        timedOut: false,
        exitCode: 0,
        durationMs: 28,
        compile: null,
        run: { stdout: 'live-crdt\nok\n', stderr: '', exitCode: 0, stdoutTruncated: false },
      },
    })

    renderEditor()
    expect(await screen.findByText('Algo Pair')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^run$/i }))

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/api/execute', {
        language: 'python',
        code: 'print("live-crdt\\nok")',
        stdin: '',
        roomId: 'room-live',
      })
    })

    expect(await screen.findByText(/live-crdt/)).toBeInTheDocument()
    expect(screen.getByText('docker')).toBeInTheDocument()
    expect(screen.getByText('exit 0')).toBeInTheDocument()
    expect(screen.getByText('28ms')).toBeInTheDocument()
    expect(screen.getByText(/Run History \(1\)/i)).toBeInTheDocument()
  })

  it('enforces read-only mode in UI for viewer role', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url.endsWith('/executions')) return { data: [] }
      return {
        data: {
          roomId: 'room-view',
          name: 'Read Only Room',
          role: 'viewer',
          visibility: 'link-view',
          revision: 1,
          collaboratorCount: 2,
          files: [{ name: 'main.js', language: 'javascript', content: 'console.log(1)' }],
        },
      }
    })

    renderEditor()
    expect(await screen.findByText(/Read-only \(viewer\)/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('New file')).not.toBeInTheDocument()
    expect(screen.getByTestId('monaco-mock')).toHaveAttribute('readonly')
  })
})
