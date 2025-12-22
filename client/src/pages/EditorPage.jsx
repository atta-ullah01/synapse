import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Editor from '@monaco-editor/react'
import {
  ArrowLeft,
  Check,
  Code2,
  Eye,
  FileCode2,
  Plus,
  Save,
  Trash2,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { apiClient, extractApiError } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { useCollaborativeRoom } from '../hooks/useCollaborativeRoom'
import { detectLanguageFromFile } from '../utils/languages'

export default function EditorPage() {
  const { roomId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const editorRef = useRef(null)

  const [room, setRoom] = useState(null)
  const [files, setFiles] = useState([])
  const [activeFileName, setActiveFileName] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showNewFileForm, setShowNewFileForm] = useState(false)
  const [newFileName, setNewFileName] = useState('')

  const activeFile = files.find((f) => f.name === activeFileName) || files[0] || null
  const canEdit = room?.role === 'owner' || room?.role === 'editor'

  const handleFilesSync = useCallback((remoteFiles) => {
    setFiles((prev) => {
      const prevMap = new Map(prev.map((f) => [f.name, f]))
      return remoteFiles.map((rf) => ({
        ...rf,
        language: prevMap.get(rf.name)?.language || rf.language,
      }))
    })
  }, [])

  const {
    synced,
    status: wsStatus,
    collaborators,
    bindMonacoEditor,
    getLiveFileContent,
  } = useCollaborativeRoom({
    roomId,
    activeFileName: activeFile?.name,
    username: user?.username,
    enabled: Boolean(room),
    onFilesSync: handleFilesSync,
  })

  useEffect(() => {
    if (synced && editorRef.current && activeFile?.name) {
      bindMonacoEditor(editorRef.current)
    }
  }, [synced, activeFile?.name, bindMonacoEditor])

  useEffect(() => {
    let cancelled = false
    async function loadRoom() {
      try {
        setLoading(true)
        const { data } = await apiClient.get(`/api/rooms/${roomId}`)
        if (cancelled) return
        setRoom(data)
        setFiles(data.files || [])
        if (data.files?.length > 0) {
          setActiveFileName(data.files[0].name)
        }
      } catch (err) {
        if (!cancelled) {
          toast.error(extractApiError(err, 'Unable to load workspace'))
          navigate('/dashboard', { replace: true })
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    loadRoom()
    return () => {
      cancelled = true
    }
  }, [roomId, navigate])

  const handleSave = useCallback(async () => {
    if (!canEdit || !room) return
    const payloadFiles = files.map((f) => ({
      ...f,
      content: getLiveFileContent(
        f.name,
        f.name === activeFileName ? editorRef.current?.getValue() ?? f.content : f.content,
      ),
    }))

    try {
      setSaving(true)
      const { data } = await apiClient.put(`/api/rooms/${roomId}/save`, {
        files: payloadFiles,
        expectedRevision: room.revision,
      })
      setRoom((prev) => ({ ...prev, revision: data.revision }))
      setFiles(data.files)
      toast.success('Workspace snapshot saved')
    } catch (err) {
      toast.error(extractApiError(err, 'Failed to save workspace'))
    } finally {
      setSaving(false)
    }
  }, [canEdit, room, files, activeFileName, roomId, getLiveFileContent])

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSave()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleSave])

  const handleCreateFile = async (e) => {
    e.preventDefault()
    if (!canEdit) return
    const name = newFileName.trim()
    if (!name) return

    try {
      const { data } = await apiClient.post(`/api/rooms/${roomId}/files`, { name })
      setFiles(data.files)
      setRoom((prev) => (prev ? { ...prev, revision: data.revision } : prev))
      setActiveFileName(data.file.name)
      setNewFileName('')
      setShowNewFileForm(false)
      toast.success(`Created ${data.file.name}`)
    } catch (err) {
      toast.error(extractApiError(err, 'Failed to create file'))
    }
  }

  const handleDeleteFile = async (e, name) => {
    e.stopPropagation()
    if (!canEdit || files.length <= 1) return

    try {
      const { data } = await apiClient.delete(
        `/api/rooms/${roomId}/files/${encodeURIComponent(name)}`,
      )
      setFiles(data.files)
      setRoom((prev) => (prev ? { ...prev, revision: data.revision } : prev))
      if (activeFileName === name && data.files.length > 0) {
        setActiveFileName(data.files[0].name)
      }
      toast.success(`Deleted ${name}`)
    } catch (err) {
      toast.error(extractApiError(err, 'Failed to delete file'))
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-synapse-dark text-white flex items-center justify-center">
        Loading workspace...
      </div>
    )
  }

  return (
    <div className="h-screen flex flex-col bg-synapse-dark text-slate-200 overflow-hidden">
      <header className="h-14 border-b border-white/10 px-4 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            aria-label="Back to dashboard"
            className="p-2 hover:bg-white/10 rounded-lg text-slate-400 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-[#FF8A4C]" />
            <span className="font-semibold text-white">{room?.name}</span>
            <span className="text-xs font-mono text-slate-400 bg-white/5 px-2 py-0.5 rounded">
              {roomId}
            </span>
          </div>
          {!canEdit && (
            <span className="inline-flex items-center gap-1 text-xs bg-amber-500/20 text-amber-300 px-2.5 py-0.5 rounded-full">
              <Eye className="w-3 h-3" /> Read-only ({room?.role})
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${
              wsStatus === 'connected'
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-slate-700/60 text-slate-300'
            }`}
          >
            {wsStatus === 'connected' ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {wsStatus}
          </span>

          <div className="hidden md:flex items-center -space-x-1.5" title="Active collaborators">
            {collaborators.slice(0, 5).map((peer) => (
              <span
                key={peer.clientId}
                style={{ backgroundColor: peer.color }}
                title={peer.isSelf ? `${peer.name} (You)` : peer.name}
                className="w-6 h-6 rounded-full border-2 border-synapse-dark flex items-center justify-center text-[10px] font-bold text-slate-900"
              >
                {peer.name.charAt(0).toUpperCase()}
              </span>
            ))}
            {collaborators.length > 0 && (
              <span className="pl-3 text-xs text-slate-400 inline-flex items-center gap-1">
                <Users className="w-3.5 h-3.5" /> {collaborators.length}
              </span>
            )}
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-medium cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save'}</span>
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <aside className="w-56 border-r border-white/10 bg-[#15161B] flex flex-col">
          <div className="p-3 border-b border-white/10 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Files
            </span>
            {canEdit && (
              <button
                type="button"
                aria-label="New file"
                onClick={() => setShowNewFileForm((v) => !v)}
                className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}
          </div>

          {showNewFileForm && (
            <form onSubmit={handleCreateFile} className="p-2 border-b border-white/10 flex gap-1">
              <input
                type="text"
                autoFocus
                placeholder="app.py"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                className="w-full px-2 py-1 text-xs rounded bg-black/40 border border-white/15 text-white focus:outline-none focus:border-[#FF8A4C]"
              />
              <button
                type="submit"
                aria-label="Create file"
                className="p-1 bg-[#FF8A4C] text-slate-900 rounded cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          <div className="flex-1 overflow-y-auto py-1">
            {files.map((file) => {
              const isSelected = file.name === activeFile?.name
              return (
                <div
                  key={file.name}
                  className={`group flex items-center justify-between px-3 py-2 text-sm cursor-pointer ${
                    isSelected
                      ? 'bg-white/10 text-white border-r-2 border-[#FF8A4C]'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                  onClick={() => setActiveFileName(file.name)}
                >
                  <div className="flex items-center gap-2 truncate">
                    <FileCode2 className="w-3.5 h-3.5 text-[#FF8A4C] shrink-0" />
                    <span className="truncate font-mono text-xs">{file.name}</span>
                  </div>
                  {canEdit && files.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Delete ${file.name}`}
                      onClick={(e) => handleDeleteFile(e, file.name)}
                      className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-400 p-0.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </aside>

        <section className="flex-1 bg-[#1e1e1e]">
          {activeFile && (
            <Editor
              key={activeFile.name}
              height="100%"
              theme="vs-dark"
              language={detectLanguageFromFile(activeFile.name).monaco}
              defaultValue={synced ? undefined : activeFile.content}
              onMount={(editor) => {
                editorRef.current = editor
                if (synced) {
                  bindMonacoEditor(editor)
                }
              }}
              options={{
                fontSize: 14,
                minimap: { enabled: false },
                automaticLayout: true,
                readOnly: !canEdit,
              }}
            />
          )}
        </section>
      </div>
    </div>
  )
}
