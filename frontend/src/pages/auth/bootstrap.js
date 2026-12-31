// MSAL v5 uses a bridge to return hidden-iframe authorization responses. The
// callback frame must not mount React, restore drafts, or run route guards.
export function startApplication(renderApp, {
  browser = window,
  documentRoot = document,
  loadBridge = () => import('@azure/msal-browser/redirect-bridge'),
} = {}) {
  if (browser.location.pathname === '/auth/callback' && browser.parent !== browser) {
    return loadBridge()
      .then(({ broadcastResponseToMainFrame }) => broadcastResponseToMainFrame())
      .catch(() => {
        documentRoot.getElementById('root').textContent = 'Microsoft sign-in could not finish. Return to the application and sign in again.'
      })
  }
  renderApp()
  return Promise.resolve()
}
