import { act, renderHook, waitFor } from '@testing-library/react'
import { clearSessionData } from '../../src/state/sessionData.js'
import { useWorkflow, WorkflowProvider } from '../../src/state/WorkflowContext.jsx'

function renderWorkflow() {
  return renderHook(() => useWorkflow(), {
    wrapper: ({ children }) => <WorkflowProvider>{children}</WorkflowProvider>,
  })
}

describe('WorkflowContext session manager', () => {
  it('saves and restores uploaded data and review edits after provider remount', async () => {
    const first = renderWorkflow()
    act(() => {
      first.result.current.createSession({
        ...first.result.current.workflow,
        upload: { fileName: 'case.xlsx', data: { cases: [{ id: 'case-1' }] }, selectedCaseIds: ['case-1'] },
        client: { fullName: 'Morgan Example' },
        cases: [{ id: 'case-1' }],
        forms: { 'case-1': { charge: 'Edited charge' } },
      })
    })

    await waitFor(() => {
      expect(window.sessionStorage.getItem('ojpc.submission.sessions')).toContain('Edited charge')
    })
    first.unmount()

    const resumed = renderWorkflow()
    expect(resumed.result.current.workflow.client.fullName).toBe('Morgan Example')
    expect(resumed.result.current.workflow.upload.fileName).toBe('case.xlsx')
    expect(resumed.result.current.workflow.forms['case-1'].charge).toBe('Edited charge')
  })

  it('switches between client cases without losing either case state', () => {
    const { result } = renderWorkflow()
    let firstId
    let secondId

    act(() => {
      firstId = result.current.createSession({
        ...result.current.workflow,
        client: { fullName: 'First Client' },
      })
      secondId = result.current.createSession({
        ...result.current.workflow,
        client: { fullName: 'Second Client' },
      })
    })

    expect(result.current.workflow.client.fullName).toBe('Second Client')
    act(() => result.current.switchSession(firstId))
    expect(result.current.workflow.client.fullName).toBe('First Client')
    act(() => result.current.switchSession(secondId))
    expect(result.current.workflow.client.fullName).toBe('Second Client')
    expect(result.current.sessions).toHaveLength(2)
  })

  it('removes a session and clears all saved sessions on logout', async () => {
    const first = renderWorkflow()
    let firstId
    act(() => {
      firstId = first.result.current.createSession({
        ...first.result.current.workflow,
        client: { fullName: 'First Client' },
      })
      first.result.current.createSession({
        ...first.result.current.workflow,
        client: { fullName: 'Second Client' },
      })
    })

    act(() => first.result.current.removeSession(firstId))
    expect(first.result.current.sessions).toHaveLength(1)
    expect(first.result.current.workflow.client.fullName).toBe('Second Client')

    await waitFor(() => expect(window.sessionStorage.getItem('ojpc.submission.sessions')).toContain('Second Client'))
    clearSessionData()
    first.unmount()

    const signedOut = renderWorkflow()
    expect(signedOut.result.current.sessions).toHaveLength(0)
    expect(signedOut.result.current.workflow.client).toBeNull()
  })
})
