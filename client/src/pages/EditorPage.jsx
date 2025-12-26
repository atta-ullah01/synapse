import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Editor from '@monaco-editor/react'
import {
  ArrowLeft,
  Check,
  Clock,
  Code2,
  Eye,
  FileCode2,
  History,
  Play,
  Plus,
  Save,
  Share2,
  Terminal,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { apiClient, extractApiError } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { useCollaborativeRoom } from '../hooks/useCollaborativeRoom'
import { detectLanguageFromFile } from '../utils/languages'
import ShareModal from '../components/ShareModal'

export default function EditorPage() {
  const { roomId } = useParams()
  const navigate = useNavigate()
  const { user, isAuthenticated } = useAuth()
  const editorRef = useRef(null)

  const [room, setRoom] = useState(null)
  const [files, setFiles] = useState([])
  const [activeFileName, setActiveFileName] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showNewFileForm, setShowNewFileForm] = useState(false)
  const [newFileName, setNewFileName] = useState('')
  const [shareOpen, setShareOpen] = useState(false)

  const [showTerminal, setShowTerminal] = useState(true)
  const [terminalTab, setTerminalTab] = useState('output')
  const [stdinText, setStdinText] = useState('')
  const [running, setRunning] = useState(false)
  const [execResult, setExecResult] = useState(null)
  const [execError, setExecError] = useState('')
  const [runHistory, setRunHistory] = useState([])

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
        const [{ data }, historyRes] = await Promise.all([
          apiClient.get(`/api/rooms/${roomId}`),
          apiClient.get(`/api/rooms/${roomId}/executions`).catch(() => ({ data: [] })),
        ])
        if (cancelled) return
        setRoom(data)
        setFiles(data.files || [])
        setRunHistory(Array.isArray(historyRes?.data) ? historyRes.data : [])
        if (data.files?.length > 0) {
          setActiveFileName(data.files[0].name)
        }
      } catch (err) {
        if (!cancelled) {
          toast.error(extractApiError(err, 'Unable to load workspace'))
          navigate(isAuthenticated ? '/dashboard' : '/', { replace: true })
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    loadRoom()
    return () => {
      cancelled = true
    }
  }, [roomId, navigate, isAuthenticated])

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

  const handleRunCode = async () => {
    if (!activeFile) return
    if (!isAuthenticated) {
      toast.error('Please sign in to execute code')
      return
    }

    const liveCode = getLiveFileContent(
      activeFile.name,
      editorRef.current?.getValue() ?? activeFile.content,
    )
    const detected = detectLanguageFromFile(activeFile.name)

    try {
      setShowTerminal(true)
      setTerminalTab('output')
      setRunning(true)
      setExecError('')
      setExecResult(null)

      const { data } = await apiClient.post('/api/execute', {
        language: detected.id,
        code: liveCode,
        stdin: stdinText,
        roomId,
      })
      setExecResult(data)
      setRunHistory((prev) => [
        {
          id: data.id || String(Date.now()),
          username: user?.username || 'You',
          language: data.language,
          driver: data.driver,
          exitCode: data.exitCode,
          timedOut: data.timedOut,
          durationMs: data.durationMs,
          createdAt: data.createdAt || new Date().toISOString(),
        },
        ...prev.slice(0, 19),
      ])
    } catch (err) {
      const message = extractApiError(err, 'Code execution failed')
      setExecError(message)
      toast.error(message)
    } finally {
      setRunning(false)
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
            onClick={() => navigate(isAuthenticated ? '/dashboard' : '/')}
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

        <div className="flex items-center gap-2.5">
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

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-medium cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Share</span>
          </button>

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

          <button
            type="button"
            onClick={handleRunCode}
            disabled={running}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#FF8A4C] hover:bg-[#ff9c68] disabled:opacity-60 text-slate-900 rounded-lg text-xs font-semibold cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{running ? 'Running...' : 'Run'}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <aside className="w-56 border-r border-white/10 bg-[#15161B] flex flex-col shrink-0">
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

        <div className="flex-1 flex flex-col overflow-hidden">
          <section className="flex-1 bg-[#1e1e1e] min-h-0">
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

          {showTerminal ? (
            <section className="h-56 border-t border-white/10 bg-[#121318] flex flex-col shrink-0">
              <div className="px-4 py-2 border-b border-white/10 flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setTerminalTab('output')}
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                      terminalTab === 'output' ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Terminal className="w-3.5 h-3.5 text-[#FF8A4C]" /> Output
                  </button>
                  <button
                    type="button"
                    onClick={() => setTerminalTab('history')}
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                      terminalTab === 'history' ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <History className="w-3.5 h-3.5 text-slate-400" /> Run History ({runHistory.length})
                  </button>

                  {terminalTab === 'output' && execResult && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-white/10 text-slate-300 font-mono">
                        {execResult.driver}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-mono ${
                          execResult.exitCode === 0 && !execResult.timedOut
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {execResult.timedOut ? 'TIMEOUT' : `exit ${execResult.exitCode}`}
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <Clock className="w-3 h-3" /> {execResult.durationMs}ms
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  aria-label="Hide terminal"
                  onClick={() => setShowTerminal(false)}
                  className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {terminalTab === 'history' ? (
                <div className="flex-1 overflow-y-auto p-3 space-y-1.5 font-mono text-xs">
                  {runHistory.length === 0 ? (
                    <span className="text-slate-500">No executions recorded in this room yet.</span>
                  ) : (
                    runHistory.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between px-3 py-1.5 rounded bg-white/5 text-slate-300"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-white">{item.username}</span>
                          <span className="text-[#FF8A4C]">{item.language}</span>
                          <span className="text-slate-400">{item.driver}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className={item.exitCode === 0 ? 'text-emerald-300' : 'text-rose-300'}>
                            {item.timedOut ? 'TIMEOUT' : `exit ${item.exitCode}`}
                          </span>
                          <span className="text-slate-400">{item.durationMs}ms</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="flex-1 grid grid-cols-1 md:grid-cols-4 overflow-hidden">
                  <div className="md:col-span-3 p-3 overflow-y-auto font-mono text-xs whitespace-pre-wrap">
                    {running ? (
                      <span className="text-slate-400">Executing in isolated sandbox...</span>
                    ) : execError ? (
                      <span className="text-rose-400">{execError}</span>
                    ) : execResult ? (
                      <div className="space-y-2">
                        {execResult.compile && !execResult.compile.ok && (
                          <div>
                            <div className="text-rose-400 font-semibold mb-1">
                              Compilation Error:
                            </div>
                            <pre className="text-rose-300 whitespace-pre-wrap">
                              {execResult.compile.stderr}
                            </pre>
                          </div>
                        )}
                        {execResult.run?.stdout && (
                          <pre className="text-emerald-200 whitespace-pre-wrap">
                            {execResult.run.stdout}
                          </pre>
                        )}
                        {execResult.run?.stderr && (
                          <pre className="text-rose-300 whitespace-pre-wrap">
                            {execResult.run.stderr}
                          </pre>
                        )}
                        {!execResult.run?.stdout &&
                          !execResult.run?.stderr &&
                          (!execResult.compile || execResult.compile.ok) && (
                            <span className="text-slate-500">(Program exited with no output)</span>
                          )}
                        {(execResult.run?.stdoutTruncated || execResult.run?.stderrTruncated) && (
                          <div className="text-amber-400 text-[11px] pt-1">
                            Notice: Output exceeded 64 KB cap and was truncated.
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-500">
                        Click Run to execute the live CRDT buffer in the sandbox.
                      </span>
                    )}
                  </div>

                  <div className="border-t md:border-t-0 md:border-l border-white/10 p-2.5 flex flex-col">
                    <label
                      htmlFor="sandbox-stdin"
                      className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1"
                    >
                      stdin
                    </label>
                    <textarea
                      id="sandbox-stdin"
                      placeholder="Optional program input..."
                      value={stdinText}
                      onChange={(e) => setStdinText(e.target.value)}
                      className="flex-1 w-full resize-none rounded-lg bg-black/40 border border-white/10 p-2 font-mono text-xs text-slate-200 focus:outline-none focus:border-[#FF8A4C]"
                    />
                  </div>
                </div>
              )}
            </section>
          ) : (
            <button
              type="button"
              onClick={() => setShowTerminal(true)}
              className="h-8 border-t border-white/10 bg-[#121318] px-4 flex items-center gap-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" /> Show Output
            </button>
          )}
        </div>
      </div>

      <ShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        room={room}
        onRoomUpdated={(updated) => setRoom((prev) => ({ ...prev, ...updated }))}
      />
    </div>
  )
}
