import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { clearLegacyWorkflows, sessionVersion } from './sessionData.js'

const WorkflowContext = createContext(null)

export function createInitialWorkflow() {
  return {
    upload: { fileName: null, data: null, selectedCaseIds: [] },
    client: null,
    cases: [],
    forms: null,
    signature: null,
  }
}

function createSessionId() {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function createSessionState(initialWorkflow) {
  if (initialWorkflow) {
    const id = createSessionId()
    return {
      sessions: [{ id, lastPath: '/upload', workflow: { ...createInitialWorkflow(), ...initialWorkflow } }],
      activeSessionId: id,
    }
  }

  return { sessions: [], activeSessionId: null }
}

export function WorkflowProvider({ children, initialWorkflow }) {
  const [state, setState] = useState(() => createSessionState(initialWorkflow))
  const [version] = useState(sessionVersion)
  const stateRef = useRef(state)
  useEffect(clearLegacyWorkflows, [])

  function updateState(update) {
    if (version !== sessionVersion()) return
    const current = stateRef.current
    const next = typeof update === 'function' ? update(current) : update
    stateRef.current = next
    setState(next)
  }

  const activeSession = state.sessions.find((session) => session.id === state.activeSessionId)
  const workflow = activeSession?.workflow ?? createInitialWorkflow()

  function setWorkflow(update) {
    updateState((current) => {
      const active = current.sessions.find((session) => session.id === current.activeSessionId)
      const base = active?.workflow ?? createInitialWorkflow()
      const nextWorkflow = typeof update === 'function' ? update(base) : update
      if (!active) {
        const id = createSessionId()
        return {
          ...current,
          sessions: [...current.sessions, { id, lastPath: '/upload', workflow: nextWorkflow }],
          activeSessionId: id,
        }
      }
      return {
        ...current,
        sessions: current.sessions.map((session) => (
          session.id === active.id ? { ...session, workflow: nextWorkflow } : session
        )),
      }
    })
  }

  function createSession(nextWorkflow = createInitialWorkflow(), { activate = true } = {}) {
    const id = createSessionId()
    updateState((current) => ({
      ...current,
      sessions: [...current.sessions, { id, lastPath: '/upload', workflow: nextWorkflow }],
      activeSessionId: activate ? id : current.activeSessionId,
    }))
    return id
  }

  function updateSession(id, nextWorkflow) {
    let found = false
    updateState((current) => {
      const sessions = current.sessions.map((session) => {
        if (session.id !== id) return session
        found = true
        return { ...session, workflow: nextWorkflow }
      })
      return found ? { ...current, sessions } : current
    })
    return found
  }

  function isActiveSession(id) {
    return stateRef.current.activeSessionId === id
  }

  function switchSession(id) {
    const selected = state.sessions.find((session) => session.id === id)
    if (!selected) return '/upload'
    updateState((current) => ({ ...current, activeSessionId: id }))
    return selected.lastPath || '/upload'
  }

  function removeSession(id) {
    updateState((current) => {
      const sessions = current.sessions.filter((session) => session.id !== id)
      const activeSessionId = current.activeSessionId === id
        ? (sessions[0]?.id ?? null)
        : current.activeSessionId
      return { ...current, sessions, activeSessionId }
    })
  }

  function setSessionPath(path) {
    updateState((current) => ({
      ...current,
      sessions: current.sessions.map((session) => (
        session.id === current.activeSessionId ? { ...session, lastPath: path } : session
      )),
    }))
  }

  const value = useMemo(() => ({
    workflow,
    setWorkflow,
    sessions: state.sessions,
    activeSessionId: state.activeSessionId,
    createSession,
    updateSession,
    isActiveSession,
    switchSession,
    removeSession,
    setSessionPath,
  }), [workflow, state])

  return (
    <WorkflowContext.Provider value={value}>
      {children}
    </WorkflowContext.Provider>
  )
}

export function useWorkflow() {
  const context = useContext(WorkflowContext)
  if (!context) {
    throw new Error('useWorkflow must be used within a WorkflowProvider')
  }
  return context
}

export function useOptionalWorkflow() {
  return useContext(WorkflowContext)
}
