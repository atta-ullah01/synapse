import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Lock, Globe, Eye, UserPlus, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { apiClient, extractApiError } from '../api/client'

export default function ShareModal({ open, onClose, room, onRoomUpdated }) {
  const dialogRef = useRef(null)
  const [copied, setCopied] = useState(false)
  const [identifier, setIdentifier] = useState('')
  const [memberRole, setMemberRole] = useState('editor')
  const [submitting, setSubmitting] = useState(false)
  const [savingVisibility, setSavingVisibility] = useState(false)

  const isOwner = room?.role === 'owner'
  const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/editor/${room?.roomId}` : ''

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      toast.success('Invite link copied')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Unable to copy automatically')
    }
  }

  const handleVisibilityChange = async (nextVisibility) => {
    if (!isOwner || !room) return
    try {
      setSavingVisibility(true)
      const { data } = await apiClient.patch(`/api/rooms/${room.roomId}/settings`, {
        visibility: nextVisibility,
      })
      onRoomUpdated?.(data)
      toast.success(`Room visibility updated to ${nextVisibility}`)
    } catch (err) {
      toast.error(extractApiError(err, 'Failed to update room visibility'))
    } finally {
      setSavingVisibility(false)
    }
  }

  const handleAddMember = async (e) => {
    e.preventDefault()
    if (!isOwner || !identifier.trim()) return
    try {
      setSubmitting(true)
      const { data } = await apiClient.post(`/api/rooms/${room.roomId}/members`, {
        identifier: identifier.trim(),
        role: memberRole,
      })
      onRoomUpdated?.(data)
      setIdentifier('')
      toast.success('Collaborator updated')
    } catch (err) {
      toast.error(extractApiError(err, 'Failed to invite collaborator'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleRemoveMember = async (userId) => {
    if (!isOwner || !room) return
    try {
      const { data } = await apiClient.delete(`/api/rooms/${room.roomId}/members/${userId}`)
      onRoomUpdated?.(data)
      toast.success('Collaborator removed')
    } catch (err) {
      toast.error(extractApiError(err, 'Failed to remove collaborator'))
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="share-dialog-title"
      onClose={onClose}
      className="m-auto w-full max-w-lg rounded-3xl bg-[#16171D] text-slate-100 border border-white/10 p-6 shadow-2xl"
    >
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 id="share-dialog-title" className="text-lg font-semibold text-white">
            Share Workspace
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Control link visibility and PostgreSQL RBAC permissions
          </p>
        </div>
        <button
          type="button"
          aria-label="Close share dialog"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="space-y-5">
        <div>
          <label className="text-xs font-medium text-slate-400 block mb-1.5">Room Link</label>
          <div className="flex gap-2">
            <input
              type="text"
              readOnly
              value={shareUrl}
              aria-label="Shareable room URL"
              className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs font-mono text-slate-300"
            />
            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-slate-400 block mb-2">Link Access Policy</label>
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: 'private', label: 'Private', Icon: Lock },
              { id: 'link-view', label: 'Link View', Icon: Eye },
              { id: 'link-edit', label: 'Link Edit', Icon: Globe },
            ].map((option) => {
              const PolicyIcon = option.Icon
              const active = room?.visibility === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={!isOwner || savingVisibility}
                  onClick={() => handleVisibilityChange(option.id)}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-[#FF8A4C]/15 border-[#FF8A4C] text-[#FF8A4C]'
                      : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                  } disabled:opacity-60 cursor-pointer`}
                >
                  <PolicyIcon className="w-3.5 h-3.5" />
                  <span>{option.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {isOwner && (
          <form onSubmit={handleAddMember} className="space-y-2">
            <label htmlFor="invite-identifier" className="text-xs font-medium text-slate-400 block">
              Invite Collaborator (Username or Email)
            </label>
            <div className="flex gap-2">
              <input
                id="invite-identifier"
                type="text"
                autoFocus
                placeholder="teammate@example.com"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF8A4C]"
              />
              <select
                aria-label="Collaborator role"
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <button
                type="submit"
                disabled={submitting || !identifier.trim()}
                className="px-3 py-2 rounded-xl bg-[#FF8A4C] text-slate-900 font-semibold text-xs flex items-center gap-1 disabled:opacity-50 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Invite</span>
              </button>
            </div>
          </form>
        )}

        <div>
          <span className="text-xs font-medium text-slate-400 block mb-2">
            Access List ({room?.collaboratorCount || 1})
          </span>
          <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/5 text-xs">
              <span>{room?.owner?.username || 'Owner'}</span>
              <span className="px-2 py-0.5 rounded bg-white/10 text-[#FF8A4C] font-semibold uppercase text-[10px]">
                owner
              </span>
            </div>
            {(room?.members || []).map((member) => (
              <div
                key={member.userId}
                className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/5 text-xs"
              >
                <div>
                  <span className="text-white">{member.username || member.userId}</span>
                  {member.email && <span className="text-slate-400 ml-2">{member.email}</span>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-white/10 text-slate-300 uppercase text-[10px]">
                    {member.role}
                  </span>
                  {isOwner && (
                    <button
                      type="button"
                      aria-label={`Remove ${member.username || member.userId}`}
                      onClick={() => handleRemoveMember(member.userId)}
                      className="text-slate-400 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </dialog>
  )
}
