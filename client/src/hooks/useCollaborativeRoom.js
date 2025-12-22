import { useCallback, useEffect, useRef, useState } from 'react'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { MonacoBinding } from 'y-monaco'
import { API_BASE_URL, apiClient } from '../api/client'
import { buildRemoteCursorCss, getColorForClient } from '../utils/cursorStyles'
import { detectLanguageFromFile } from '../utils/languages'

function toWsBaseUrl(httpUrl) {
  return httpUrl.replace(/^http/i, 'ws').replace(/\/$/, '') + '/doc'
}

export function useCollaborativeRoom({ roomId, activeFileName, username, enabled = true, onFilesSync }) {
  const docRef = useRef(null)
  const providerRef = useRef(null)
  const bindingRef = useRef(null)
  const styleTagRef = useRef(null)
  const reconnectTimerRef = useRef(null)

  const [synced, setSynced] = useState(false)
  const [status, setStatus] = useState('connecting')
  const [collaborators, setCollaborators] = useState([])

  useEffect(() => {
    if (!enabled || !roomId) return undefined

    let disposed = false
    const ydoc = new Y.Doc()
    docRef.current = ydoc
    const filesMap = ydoc.getMap('files')

    const styleTag = document.createElement('style')
    styleTag.setAttribute('data-synapse-cursors', roomId)
    document.head.appendChild(styleTag)
    styleTagRef.current = styleTag

    const provider = new WebsocketProvider(toWsBaseUrl(API_BASE_URL), roomId, ydoc, {
      connect: false,
      disableBc: true,
      shouldReconnect: () => false,
    })
    providerRef.current = provider

    provider.awareness.setLocalStateField('user', {
      name: username || 'Guest',
      color: getColorForClient(ydoc.clientID),
    })

    const updateCollaboratorsAndStyles = () => {
      const states = provider.awareness.getStates()
      styleTag.textContent = buildRemoteCursorCss(states, ydoc.clientID)

      const peerList = []
      states.forEach((st, cid) => {
        if (st?.user) {
          peerList.push({
            clientId: cid,
            name: st.user.name,
            color: st.user.color || getColorForClient(cid),
            isSelf: cid === ydoc.clientID,
          })
        }
      })
      setCollaborators(peerList)
    }

    const syncFilesToState = () => {
      if (!onFilesSync) return
      const nextFiles = []
      filesMap.forEach((yText, name) => {
        nextFiles.push({
          name,
          language: detectLanguageFromFile(name).id,
          content: typeof yText?.toString === 'function' ? yText.toString() : '',
        })
      })
      if (nextFiles.length > 0) {
        onFilesSync(nextFiles)
      }
    }

    const onSync = (isSynced) => {
      if (disposed) return
      setSynced(isSynced)
      if (isSynced) syncFilesToState()
    }

    const onStatus = ({ status: nextStatus }) => {
      if (disposed) return
      setStatus(nextStatus)
    }

    let reconnectAttempt = 0
    const connectWithFreshTicket = async () => {
      if (disposed) return
      try {
        setStatus('connecting')
        const { data } = await apiClient.post('/api/auth/ws-ticket', { roomId })
        if (disposed) return
        provider.params = { ticket: data.ticket }
        reconnectAttempt = 0
        provider.connect()
      } catch {
        if (disposed) return
        setStatus('disconnected')
        const delayMs = Math.min(8000, 500 * 2 ** reconnectAttempt)
        reconnectAttempt += 1
        reconnectTimerRef.current = setTimeout(connectWithFreshTicket, delayMs)
      }
    }

    const onConnectionClose = () => {
      if (disposed) return
      provider.disconnect()
      const delayMs = Math.min(8000, 400 * 2 ** reconnectAttempt)
      reconnectAttempt += 1
      reconnectTimerRef.current = setTimeout(connectWithFreshTicket, delayMs)
    }

    provider.on('sync', onSync)
    provider.on('status', onStatus)
    provider.on('connection-close', onConnectionClose)
    provider.awareness.on('change', updateCollaboratorsAndStyles)
    filesMap.observe(syncFilesToState)

    connectWithFreshTicket()

    return () => {
      disposed = true
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
      filesMap.unobserve(syncFilesToState)
      provider.awareness.off('change', updateCollaboratorsAndStyles)
      provider.off('sync', onSync)
      provider.off('status', onStatus)
      provider.off('connection-close', onConnectionClose)
      if (bindingRef.current) {
        bindingRef.current.destroy()
        bindingRef.current = null
      }
      provider.destroy()
      ydoc.destroy()
      styleTag.remove()
      docRef.current = null
      providerRef.current = null
      styleTagRef.current = null
    }
  }, [enabled, roomId, username, onFilesSync])

  const bindMonacoEditor = useCallback(
    (editor) => {
      if (bindingRef.current) {
        bindingRef.current.destroy()
        bindingRef.current = null
      }
      if (!editor || !docRef.current || !providerRef.current || !activeFileName) return

      const model = editor.getModel()
      if (!model) return

      const filesMap = docRef.current.getMap('files')
      const yText = filesMap.get(activeFileName)
      if (!yText) return

      bindingRef.current = new MonacoBinding(
        yText,
        model,
        new Set([editor]),
        providerRef.current.awareness,
      )
    },
    [activeFileName],
  )

  const getLiveFileContent = useCallback(
    (fileName, fallbackContent = '') => {
      const filesMap = docRef.current?.getMap('files')
      const yText = filesMap?.get(fileName)
      if (yText && typeof yText.toString === 'function') {
        return yText.toString()
      }
      return fallbackContent
    },
    [],
  )

  return {
    synced,
    status,
    collaborators,
    bindMonacoEditor,
    getLiveFileContent,
    ydocRef: docRef,
  }
}
