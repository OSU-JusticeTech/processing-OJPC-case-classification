import { act, render, renderHook, waitFor } from '@testing-library/react'
import { AuthProvider, useAuth } from '../../../src/pages/auth/AuthContext.jsx'
import { testAuth, OJPC_TENANT, OSU_TENANT, syntheticAccount } from '../../authFixtures.js'

function renderAuth(fixture = testAuth()) {
  return { ...renderHook(() => useAuth(), { wrapper: ({ children }) => <AuthProvider client={fixture.client}>{children}</AuthProvider> }), ...fixture }
}

describe('AuthContext', () => {
  it('requires the shared provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const silence = (event) => event.preventDefault()
    window.addEventListener('error', silence)
    function Orphan() { useAuth(); return null }
    expect(() => render(<Orphan />)).toThrow('useAuth must be used within an AuthProvider')
    window.removeEventListener('error', silence)
  })

  it('initializes MSAL before restoring a session', async () => {
    const { result, msal, createMsal } = renderAuth(testAuth({ account: null }))
    await waitFor(() => expect(result.current.status).toBe('signedOut'))
    expect(msal.initialize).toHaveBeenCalledOnce()
    expect(createMsal.mock.calls[0][0]).toMatchObject({
      auth: { authority: 'https://login.microsoftonline.com/common' }, cache: { cacheLocation: 'sessionStorage' },
    })
    expect(result.current.user).toBeNull()
    expect(msal.handleRedirectPromise).toHaveBeenCalledWith({ navigateToLoginRequestUrl: false })
    expect(createMsal.mock.calls[0][0].auth).not.toHaveProperty('navigateToLoginRequestUrl')
  })

  it.each([OJPC_TENANT, OSU_TENANT])('represents identity by tenant and object ID for %s', async (tenant) => {
    const { result } = renderAuth(testAuth({ account: syntheticAccount(tenant) }))
    await waitFor(() => expect(result.current.user?.tid).toBe(tenant))
    expect(result.current.authorization).toEqual({}) // still needs the API's authorization
  })

  it('clears user and authorizations synchronously before Microsoft logout completes', async () => {
    const { result, client, msal } = renderAuth()
    await waitFor(() => expect(result.current.status).toBe('signedIn'))
    await act(() => client.authorize('submission'))
    await act(() => result.current.logout())
    expect(result.current.user).toBeNull()
    expect(result.current.authorization).toEqual({})
    expect(result.current.epoch).toBe(1)
    expect(msal.clearCache).toHaveBeenCalledOnce()
    expect(msal.logoutRedirect).toHaveBeenCalledOnce()
  })
})
