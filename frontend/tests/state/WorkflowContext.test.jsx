import { act, renderHook } from '@testing-library/react'
import { clearSessionData } from '../../src/state/sessionData.js'
import { useWorkflow, WorkflowProvider } from '../../src/state/WorkflowContext.jsx'

function renderWorkflow() {
  return renderHook(() => useWorkflow(), {
    wrapper: ({ children }) => <WorkflowProvider>{children}</WorkflowProvider>,
  })
}

describe('WorkflowContext session manager', () => {
  it('holds uploaded data and review edits only until the provider unmounts', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const write = vi.spyOn(Storage.prototype, 'setItem')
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

    expect(first.result.current.workflow.upload.fileName).toBe('case.xlsx')
    expect(first.result.current.workflow.forms['case-1'].charge).toBe('Edited charge')
    first.unmount()

    const resumed = renderWorkflow()
    expect(resumed.result.current.sessions).toHaveLength(0)
    expect(resumed.result.current.workflow.client).toBeNull()
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('deletes legacy tab drafts without reading them or clearing unrelated settings', () => {
    const legacyKey = 'ojpc.submission.sessions'
    window.sessionStorage.setItem(legacyKey, JSON.stringify({ client: 'Synthetic legacy client' }))
    window.sessionStorage.setItem('unrelated-setting', 'keep')
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const { result } = renderWorkflow()
    expect(result.current.sessions).toHaveLength(0)
    expect(read).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem(legacyKey)).toBeNull()
    expect(window.sessionStorage.getItem('unrelated-setting')).toBe('keep')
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

  it('removes an application and rejects late updates from the signed-out session', () => {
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

    const { activeSessionId, updateSession } = first.result.current
    window.sessionStorage.setItem('ojpc.submission.sessions', 'synthetic legacy data')
    clearSessionData()
    expect(window.sessionStorage.getItem('ojpc.submission.sessions')).toBeNull()
    act(() => expect(updateSession(activeSessionId, {})).toBe(false))
    first.unmount()

    const signedOut = renderWorkflow()
    expect(signedOut.result.current.sessions).toHaveLength(0)
    expect(signedOut.result.current.workflow.client).toBeNull()
  })
})
