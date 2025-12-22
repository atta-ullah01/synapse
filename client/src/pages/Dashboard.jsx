import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  LayoutGrid,
  FolderGit2,
  LogOut,
  Plus,
  Search,
  ChevronRight,
  ChevronDown,
  FileCode2,
  Code2,
  Users,
  ArrowUpRight,
  Trash2,
  Lock,
  Globe,
  Eye,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { apiClient, extractApiError } from '../api/client'
import { useAuth } from '../context/AuthContext'

const VISIBILITY_LABELS = {
  private: { label: 'Private', Icon: Lock, tone: 'bg-slate-200/80 text-slate-700' },
  'link-view': { label: 'Link View', Icon: Eye, tone: 'bg-sky-100 text-sky-700' },
  'link-edit': { label: 'Link Edit', Icon: Globe, tone: 'bg-emerald-100 text-emerald-700' },
}

const ROLE_LABELS = {
  owner: 'bg-slate-900 text-white',
  editor: 'bg-amber-100 text-amber-800',
  viewer: 'bg-slate-200 text-slate-700',
}

function parseRoomIdInput(input) {
  const trimmed = String(input || '').trim()
  if (!trimmed) return ''
  const editorMatch = trimmed.match(/\/editor\/([a-zA-Z0-9_-]+)/)
  if (editorMatch) return editorMatch[1]
  return trimmed
}

export default function Dashboard() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  const [activeTab, setActiveTab] = useState('dashboard')
  const [rooms, setRooms] = useState([])
  const [loadingRooms, setLoadingRooms] = useState(true)
  const [newRoomName, setNewRoomName] = useState('')
  const [initialLanguage, setInitialLanguage] = useState('javascript')
  const [visibility, setVisibility] = useState('private')
  const [creatingRoom, setCreatingRoom] = useState(false)
  const [joinRoomId, setJoinRoomId] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [expandedRoomId, setExpandedRoomId] = useState(null)
  const [roomPendingDelete, setRoomPendingDelete] = useState(null)
  const [deleting, setDeleting] = useState(false)

  const deleteDialogRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    async function loadRooms() {
      try {
        const { data } = await apiClient.get('/api/rooms/mine')
        if (!cancelled) {
          setRooms(Array.isArray(data) ? data : [])
        }
      } catch (err) {
        if (!cancelled) {
          toast.error(extractApiError(err, 'Failed to load rooms'))
        }
      } finally {
        if (!cancelled) {
          setLoadingRooms(false)
        }
      }
    }
    loadRooms()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const dialog = deleteDialogRef.current
    if (!dialog) return
    if (roomPendingDelete && !dialog.open) {
      dialog.showModal()
    } else if (!roomPendingDelete && dialog.open) {
      dialog.close()
    }
  }, [roomPendingDelete])

  const handleCreateRoom = async (e) => {
    e.preventDefault()
    if (!newRoomName.trim()) {
      return toast.error('Please enter a room name')
    }
    try {
      setCreatingRoom(true)
      const { data } = await apiClient.post('/api/rooms/create', {
        name: newRoomName.trim(),
        initialLanguage,
        visibility,
      })
      toast.success('Workspace created')
      navigate(`/editor/${data.roomId}`)
    } catch (err) {
      toast.error(extractApiError(err, 'Failed to create room'))
    } finally {
      setCreatingRoom(false)
    }
  }

  const handleJoinRoom = (e) => {
    e.preventDefault()
    const parsedId = parseRoomIdInput(joinRoomId)
    if (!parsedId) return toast.error('Please enter a valid Room ID or share link')
    navigate(`/editor/${parsedId}`)
  }

  const handleConfirmDelete = async () => {
    if (!roomPendingDelete) return
    try {
      setDeleting(true)
      await apiClient.delete(`/api/rooms/${roomPendingDelete.roomId}`)
      setRooms((prev) => prev.filter((r) => r.roomId !== roomPendingDelete.roomId))
      toast.success(`Deleted "${roomPendingDelete.name}"`)
      setRoomPendingDelete(null)
    } catch (err) {
      toast.error(extractApiError(err, 'Failed to delete room'))
    } finally {
      setDeleting(false)
    }
  }

  const handleLogout = () => {
    logout()
    navigate('/', { replace: true })
  }

  const filteredRooms = rooms.filter((r) => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return true
    return (
      r.name.toLowerCase().includes(q) ||
      r.roomId.toLowerCase().includes(q) ||
      (r.owner?.username || '').toLowerCase().includes(q)
    )
  })

  return (
    <div className="min-h-screen flex bg-[#FFFDFB]">
      <aside className="w-20 lg:w-64 bg-synapse-dark text-slate-400 flex flex-col justify-between p-4 lg:p-6 shrink-0">
        <div>
          <div className="flex items-center gap-3 text-white mb-12 px-2">
            <div className="w-9 h-9 bg-white/10 rounded-xl flex items-center justify-center shrink-0">
              <Code2 className="w-5 h-5 text-[#FF8A4C]" />
            </div>
            <span className="text-lg font-bold tracking-tight hidden lg:block">Synapse</span>
          </div>

          <nav className="space-y-2" aria-label="Workspace navigation">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-medium transition-all cursor-pointer ${
                activeTab === 'dashboard'
                  ? 'bg-white/10 text-white'
                  : 'hover:text-white hover:bg-white/5'
              }`}
            >
              <LayoutGrid className="w-5 h-5 shrink-0" />
              <span className="hidden lg:block">Dashboard</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('rooms')}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-medium transition-all cursor-pointer ${
                activeTab === 'rooms'
                  ? 'bg-white/10 text-white'
                  : 'hover:text-white hover:bg-white/5'
              }`}
            >
              <FolderGit2 className="w-5 h-5 shrink-0" />
              <span className="hidden lg:block">My Rooms ({rooms.length})</span>
            </button>
          </nav>
        </div>

        <div className="space-y-4">
          <div className="hidden lg:flex items-center gap-3 px-3 py-2 bg-white/5 rounded-xl">
            <div className="w-8 h-8 rounded-full bg-linear-to-tr from-[#FF8A4C] to-pink-500 flex items-center justify-center text-white font-bold text-xs shrink-0">
              {user?.username?.charAt(0).toUpperCase() || 'U'}
            </div>
            <div className="overflow-hidden">
              <p className="text-sm font-medium text-white truncate">{user?.username}</p>
              <p className="text-xs text-slate-500 truncate">{user?.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <LogOut className="w-5 h-5 shrink-0" />
            <span className="hidden lg:block">Log Out</span>
          </button>
        </div>
      </aside>

      <main className="flex-1 p-6 lg:p-12 max-w-6xl mx-auto w-full">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-10">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">
              {activeTab === 'dashboard' ? 'Your Workspace' : 'All Workspaces'}
            </h1>
            <p className="text-slate-500 mt-1">
              {activeTab === 'dashboard'
                ? 'Launch an interactive room backed by PostgreSQL WAL & Redis sync'
                : 'Manage owned and shared collaborative rooms'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="search"
                aria-label="Search rooms"
                placeholder="Search rooms..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-synapse-dark w-full sm:w-64"
              />
            </div>
          </div>
        </header>

        {activeTab === 'dashboard' ? (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-12">
              <div className="bg-accent-peach rounded-4xl p-7 flex flex-col justify-between border border-orange-100/60 shadow-sm md:col-span-2 lg:col-span-2">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-orange-600/80 bg-orange-200/50 px-3 py-1 rounded-full">
                    New Collaborative Room
                  </span>
                  <h2 className="text-xl font-bold text-slate-900 mt-4">Start Live Session</h2>
                  <p className="text-sm text-slate-600 mt-1">
                    Configure initial starter file and access policy before launching.
                  </p>
                </div>

                <form onSubmit={handleCreateRoom} className="mt-6 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      aria-label="Room name"
                      placeholder="e.g. graph-interview"
                      value={newRoomName}
                      onChange={(e) => setNewRoomName(e.target.value)}
                      className="sm:col-span-1 px-4 py-2.5 rounded-xl bg-white border border-orange-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                    <select
                      aria-label="Starter language"
                      value={initialLanguage}
                      onChange={(e) => setInitialLanguage(e.target.value)}
                      className="px-3 py-2.5 rounded-xl bg-white border border-orange-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="javascript">JavaScript (Node)</option>
                      <option value="python">Python 3</option>
                      <option value="cpp">C++ 17/20</option>
                      <option value="java">Java</option>
                    </select>
                    <select
                      aria-label="Room visibility"
                      value={visibility}
                      onChange={(e) => setVisibility(e.target.value)}
                      className="px-3 py-2.5 rounded-xl bg-white border border-orange-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="private">Private (Invite Only)</option>
                      <option value="link-view">Link: Read-Only</option>
                      <option value="link-edit">Link: Read & Edit</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={creatingRoom}
                    className="w-full py-2.5 bg-synapse-dark text-white rounded-xl text-sm font-medium hover:bg-slate-800 disabled:opacity-60 transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{creatingRoom ? 'Creating...' : 'Create Workspace'}</span>
                  </button>
                </form>
              </div>

              <div className="bg-accent-pink rounded-4xl p-7 flex flex-col justify-between border border-pink-100/60 shadow-sm">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-pink-600/80 bg-pink-200/50 px-3 py-1 rounded-full">
                    Collaborate
                  </span>
                  <h2 className="text-xl font-bold text-slate-900 mt-4">Join Workspace</h2>
                  <p className="text-sm text-slate-600 mt-1">Paste a room ID or share URL.</p>
                </div>

                <form onSubmit={handleJoinRoom} className="mt-6 space-y-3">
                  <input
                    type="text"
                    aria-label="Room ID or URL"
                    placeholder="Room ID or URL..."
                    value={joinRoomId}
                    onChange={(e) => setJoinRoomId(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-white border border-pink-200/80 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <button
                    type="submit"
                    className="w-full py-2.5 bg-white text-slate-900 border border-pink-200 rounded-xl text-sm font-medium hover:bg-pink-50 transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Enter Room</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                </form>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Your Recent Rooms</h3>
                <p className="text-xs text-slate-500">
                  {rooms.length} accessible workspace{rooms.length === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('rooms')}
                className="text-sm font-medium text-synapse-dark hover:underline cursor-pointer"
              >
                Manage All →
              </button>
            </div>
          </>
        ) : null}

        <div className="space-y-4">
          {loadingRooms ? (
            <div className="text-center py-12 bg-white rounded-3xl border border-slate-100 text-slate-500">
              Loading rooms...
            </div>
          ) : filteredRooms.length === 0 ? (
            <div className="text-center py-14 bg-white rounded-3xl border border-dashed border-slate-200">
              <FileCode2 className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <h4 className="text-slate-900 font-medium">No rooms found</h4>
              <p className="text-slate-500 text-sm mt-1">
                {searchQuery
                  ? 'No rooms matched your search query.'
                  : 'Create your first workspace above to get started.'}
              </p>
            </div>
          ) : (
            filteredRooms.map((room) => {
              const vis = VISIBILITY_LABELS[room.visibility] || VISIBILITY_LABELS.private
              const VisIcon = vis.Icon
              const isExpanded = expandedRoomId === room.roomId

              return (
                <div
                  key={room._id || room.roomId}
                  className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden transition-all"
                >
                  <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors">
                    <button
                      type="button"
                      onClick={() => setExpandedRoomId(isExpanded ? null : room.roomId)}
                      className="flex items-center gap-4 text-left cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600 shrink-0">
                        {isExpanded ? (
                          <ChevronDown className="w-5 h-5" />
                        ) : (
                          <ChevronRight className="w-5 h-5" />
                        )}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-semibold text-slate-900">{room.name}</h4>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-full uppercase ${
                              ROLE_LABELS[room.role] || ROLE_LABELS.viewer
                            }`}
                          >
                            {room.role}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${vis.tone}`}
                          >
                            <VisIcon className="w-3 h-3" />
                            {vis.label}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                          <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">
                            ID: {room.roomId}
                          </span>
                          <span>•</span>
                          <span>
                            {room.files?.length || 0} file{(room.files?.length || 0) === 1 ? '' : 's'}
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3.5 h-3.5" />
                            {room.collaboratorCount || 1}{' '}
                            {(room.collaboratorCount || 1) === 1 ? 'member' : 'members'}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      {room.role === 'owner' && (
                        <button
                          type="button"
                          aria-label={`Delete ${room.name}`}
                          onClick={() => setRoomPendingDelete(room)}
                          className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => navigate(`/editor/${room.roomId}`)}
                        className="px-4 py-2 bg-synapse-dark text-white text-sm font-medium rounded-xl hover:bg-slate-800 transition-all cursor-pointer"
                      >
                        Open IDE
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="bg-slate-50/70 px-6 py-4 border-t border-slate-100">
                      <p className="text-xs font-semibold uppercase text-slate-400 mb-3 tracking-wider">
                        Workspace Files
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {room.files?.map((file, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => navigate(`/editor/${room.roomId}`)}
                            className="flex items-center gap-2 px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-700 hover:border-synapse-dark transition-all cursor-pointer"
                          >
                            <FileCode2 className="w-4 h-4 text-[#FF8A4C]" />
                            <span className="font-mono">{file.name}</span>
                            <span className="text-[11px] uppercase text-slate-400">
                              {file.language}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </main>

      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-room-title"
        onClose={() => setRoomPendingDelete(null)}
        className="m-auto rounded-3xl bg-white p-6 max-w-md w-full shadow-2xl border border-slate-100"
      >
        <h1 id="delete-room-title" className="text-lg font-bold text-slate-900">
          Delete Workspace?
        </h1>
        <p className="text-sm text-slate-600 mt-2">
          This permanently deletes{' '}
          <span className="font-semibold text-slate-900">{roomPendingDelete?.name}</span> and its
          CRDT WAL/snapshot history for all collaborators.
        </p>
        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => setRoomPendingDelete(null)}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={handleConfirmDelete}
            className="px-4 py-2 text-sm font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 rounded-xl cursor-pointer"
          >
            {deleting ? 'Deleting...' : 'Delete Room'}
          </button>
        </div>
      </dialog>
    </div>
  )
}
