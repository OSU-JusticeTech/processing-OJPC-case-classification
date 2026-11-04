import { createContext, useContext, useState } from 'react'

const WorkflowContext = createContext(null)

function createInitialWorkflow() {
  return {
    upload: { fileName: null, data: null, selectedCaseIds: [] },
    client: null,
    cases: [],
    forms: null,
    signature: null,
  }
}

export function WorkflowProvider({ children, initialWorkflow }) {
  const [workflow, setWorkflow] = useState(() => ({
    ...createInitialWorkflow(),
    ...initialWorkflow,
  }))

  return (
    <WorkflowContext.Provider value={{ workflow, setWorkflow }}>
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
