import { readAuthConfig } from '../src/api/auth.js'
import { authEnv, OJPC_TENANT, testAuth, USER_ID } from './authFixtures.js'
import { json } from './devAuthFixtures.js'

const me = (extra) => json({ tid: OJPC_TENANT, oid: USER_ID, ...extra })

describe('roles from a Microsoft sign-in', () => {
  it('takes the roles and permissions the Processing API returns, not the ones in the browser', async () => {
    const { client } = testAuth({ fetcher: vi.fn(async (input) => input.includes('/api/processing/')
      ? me({ roles: ['attorney'], permissions: ['results:override', 7] })
      : me({ roles: ['admin'], permissions: ['rules:write'] })) })
    await client.initialize()
    expect(client.getSnapshot().user.permissions).toBeUndefined()
    await client.authorize('processing')
    await client.authorize('submission')
    expect(client.getSnapshot().user).toMatchObject({ roles: ['attorney'], permissions: ['results:override'] })
  })

  it('grants nothing when the API names no permissions', async () => {
    const { client } = testAuth({ fetcher: vi.fn(async () => me()) })
    await client.initialize()
    await client.authorize('processing')
    expect(client.getSnapshot().user).toMatchObject({ roles: [], permissions: [] })
  })

  it('restricts an account the API refuses for having no role', async () => {
    const { client } = testAuth({ fetcher: vi.fn(async () => json({ detail: 'no role' }, 403)) })
    await client.initialize()
    await expect(client.authorize('processing')).rejects.toThrow('ask for a role')
    expect(client.getSnapshot().status).toBe('restricted')
  })
})

describe('the directory people sign in through', () => {
  it('is their own unless one is configured', async () => {
    const own = testAuth()
    await own.client.initialize()
    expect(own.createMsal.mock.calls[0][0].auth.authority).toBe('https://login.microsoftonline.com/common')
    const one = testAuth({ env: { ...authEnv, VITE_ENTRA_TENANT_ID: OJPC_TENANT } })
    await one.client.initialize()
    expect(one.createMsal.mock.calls[0][0].auth.authority).toBe(`https://login.microsoftonline.com/${OJPC_TENANT}`)
  })

  it.each(['common', 'ohiojpc.org', '<tenant-id>'])('refuses %s as a directory', (value) => {
    expect(() => readAuthConfig({ ...authEnv, VITE_ENTRA_TENANT_ID: value })).toThrow('not configured')
  })
})
