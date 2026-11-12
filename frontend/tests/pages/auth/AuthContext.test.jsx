import { act, render, renderHook, screen } from '@testing-library/react'
import { AuthProvider, useAuth } from '../../../src/pages/auth/AuthContext.jsx'
import * as authApi from '../../../src/api/auth.js'

function renderAuth() {
  return renderHook(() => useAuth(), { wrapper: AuthProvider })
}

describe('AuthContext', () => {
  it('throws if useAuth is used outside AuthProvider', () => {
    // React reports the expected error to the console and to jsdom; keep the output clean
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const silence = (e) => e.preventDefault()
    window.addEventListener('error', silence)
    function Orphan() {
      useAuth()
      return null
    }

    expect(() => render(<Orphan />)).toThrow('useAuth must be used within an AuthProvider')
    window.removeEventListener('error', silence)
  })

  it('starts logged out', () => {
    const { result } = renderAuth()

    expect(result.current.user).toBeNull()
    expect(result.current.isAuthenticating).toBe(false)
    expect(result.current.authError).toBeNull()
  })

  it('sets the user after a successful login', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValue({
      token: 'stub-token',
      user: { email: 'staff@example.org' },
    })
    const { result } = renderAuth()

    await act(() => result.current.login('staff@example.org', 'secret'))

    expect(result.current.user).toEqual({ email: 'staff@example.org' })
    expect(result.current.isAuthenticating).toBe(false)
  })

  it('stores the error message after a failed login', async () => {
    vi.spyOn(authApi, 'login').mockRejectedValue(new Error('Invalid email or password.'))
    const { result } = renderAuth()

    await act(async () => {
      await expect(result.current.login('staff@example.org', 'wrong')).rejects.toThrow()
    })

    expect(result.current.user).toBeNull()
    expect(result.current.authError).toBe('Invalid email or password.')
  })

  it('clears the user on logout', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValue({ user: { email: 'staff@example.org' } })
    const { result } = renderAuth()
    await act(() => result.current.login('staff@example.org', 'secret'))

    act(() => result.current.logout())

    expect(result.current.user).toBeNull()
  })
})
