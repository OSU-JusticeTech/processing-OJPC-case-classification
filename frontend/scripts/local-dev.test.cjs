const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { checkLocalSettings } = require('./run-local-dev.cjs')

const modules = import('./local-dev-proxy.mjs')
const localEnv = { AUTH_MODE: 'dev', APP_ENV: 'development', NODE_ENV: 'development', OJPC_LOCAL_DEV_KEY: 'ab'.repeat(32) }
const settings = { AUTH_MODE: 'dev', APP_ENV: 'development' }
const request = (changes = {}) => ({ method: 'GET', socket: { remoteAddress: '127.0.0.1' },
  headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin' }, ...changes })

test('local launcher requires explicit opt-in and refuses production overrides or reusable keys', () => {
  assert.doesNotThrow(() => checkLocalSettings(settings))
  for (const config of [{}, { AUTH_MODE: 'dev' }, { ...settings, APP_ENV: 'production' },
    { ...settings, AUTH_MODE: 'entra' }, { ...settings, OJPC_LOCAL_DEV_KEY: 'reusable' }]) {
    assert.throws(() => checkLocalSettings(config))
  }
  for (const env of [{ NODE_ENV: 'production' }, { APP_ENV: 'production' }, { AUTH_MODE: 'entra' },
    { OJPC_LOCAL_DEV_KEY: localEnv.OJPC_LOCAL_DEV_KEY }]) assert.throws(() => checkLocalSettings(settings, env))
})

test('the proxy capability cannot activate in production builds, preview, or incomplete configuration', async () => {
  const { localDevProxy } = await modules
  assert.equal(localDevProxy({}, { command: 'serve' }), null)
  assert.equal(localDevProxy({ AUTH_MODE: 'entra' }, { command: 'build' }), null)
  for (const [env, options] of [
    [localEnv, { command: 'build' }], [localEnv, { command: 'serve', isPreview: true }],
    [{ ...localEnv, APP_ENV: 'production' }, { command: 'serve' }],
    [{ ...localEnv, NODE_ENV: 'production' }, { command: 'serve' }],
    [{ ...localEnv, OJPC_LOCAL_DEV_KEY: '' }, { command: 'serve' }],
  ]) assert.throws(() => localDevProxy(env, options))
})

test('local proxy rejects DNS rebinding, foreign origins, remote peers, and forwarded requests', async () => {
  const { verifyLocalBrowserRequest } = await modules
  assert.equal(verifyLocalBrowserRequest(request()), true)
  assert.equal(verifyLocalBrowserRequest(request({ method: 'POST', headers: {
    host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin',
  } })), true)
  for (const headers of [
    { host: 'evil.example:5173' }, { host: 'localhost:5173', origin: 'https://evil.example' },
    { host: 'localhost:5173', origin: 'http://localhost:9999' },
    { host: 'localhost:5173', 'sec-fetch-site': 'cross-site' },
    { host: 'localhost:5173', 'sec-fetch-site': 'same-site' },
    { host: 'localhost:5173', 'x-forwarded-for': '127.0.0.1' },
    { host: 'localhost:5173', forwarded: 'for=127.0.0.1' },
  ]) assert.equal(verifyLocalBrowserRequest(request({ headers })), false)
  assert.equal(verifyLocalBrowserRequest(request({ method: 'POST' })), false)
  assert.equal(verifyLocalBrowserRequest(request({ socket: { remoteAddress: '192.0.2.1' } })), false)
})

test('capability injection requires middleware approval and replaces browser-supplied values', async () => {
  const { localDevProxy } = await modules
  const boundary = localDevProxy(localEnv, { command: 'serve' })
  let middleware
  boundary.plugin.configureServer({ middlewares: { use: (fn) => { middleware = fn } } })
  const proxy = new EventEmitter()
  boundary.configure(proxy)
  const outgoing = new Map()
  let rejected = false
  const upstream = { setHeader: (key, value) => outgoing.set(key, value), destroy: () => { rejected = true } }
  const allowed = request()
  allowed.headers['x-ojpc-local-dev'] = 'attacker-value'
  middleware(allowed, {}, () => {})
  proxy.emit('proxyReq', upstream, allowed)
  assert.equal(rejected, false)
  assert.equal(allowed.headers['x-ojpc-local-dev'], undefined)
  assert.equal(outgoing.get('X-OJPC-Local-Dev'), localEnv.OJPC_LOCAL_DEV_KEY)
  assert.equal(outgoing.get('Origin'), 'http://localhost:5173')
  proxy.emit('proxyReq', upstream, request())
  assert.equal(rejected, true)
})

test('developer UI refuses network host, alternate port, and external proxy overrides', async () => {
  const { localDevProxy } = await modules
  const boundary = localDevProxy(localEnv, { command: 'serve' })
  const server = { host: '127.0.0.1', port: 5173, strictPort: true, proxy: {
    '/api': { target: 'http://127.0.0.1:8080' }, '/api/processing': { target: 'http://127.0.0.1:8000' },
  } }
  assert.doesNotThrow(() => boundary.plugin.configResolved({ server }))
  for (const override of [{ host: '0.0.0.0' }, { host: true }, { port: 5174 }, { strictPort: false },
    { proxy: { ...server.proxy, '/api': { target: 'https://remote.example' } } }]) {
    assert.throws(() => boundary.plugin.configResolved({ server: { ...server, ...override } }))
  }
})
