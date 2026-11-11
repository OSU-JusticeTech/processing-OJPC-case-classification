import { startApplication } from '../../../src/pages/auth/bootstrap.js'

it('uses the MSAL bridge on the exact hidden-iframe callback without mounting application pages', async () => {
  const renderApp = vi.fn()
  const broadcastResponseToMainFrame = vi.fn().mockResolvedValue()
  const loadBridge = vi.fn(async () => ({ broadcastResponseToMainFrame }))
  await startApplication(renderApp, {
    browser: { location: { pathname: '/auth/callback' }, parent: {} }, loadBridge,
  })
  expect(broadcastResponseToMainFrame).toHaveBeenCalledOnce()
  expect(renderApp).not.toHaveBeenCalled()
})

it('mounts the normal callback page for top-level redirect completion', async () => {
  const browser = { location: { pathname: '/auth/callback' } }
  browser.parent = browser
  const renderApp = vi.fn()
  const loadBridge = vi.fn()
  await startApplication(renderApp, { browser, loadBridge })
  expect(renderApp).toHaveBeenCalledOnce()
  expect(loadBridge).not.toHaveBeenCalled()
})

it('does not loop into application navigation if the iframe bridge fails', async () => {
  const renderApp = vi.fn()
  const root = { textContent: '' }
  await startApplication(renderApp, {
    browser: { location: { pathname: '/auth/callback' }, parent: {} },
    documentRoot: { getElementById: () => root },
    loadBridge: vi.fn().mockRejectedValue(new Error('invalid callback')),
  })
  expect(root.textContent).toContain('sign-in could not finish')
  expect(renderApp).not.toHaveBeenCalled()
})
