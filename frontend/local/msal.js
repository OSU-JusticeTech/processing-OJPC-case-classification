// Stands in for @azure/msal-browser when the app runs through local/start.sh.
// It always has one signed-in account and never contacts Microsoft.
const account = {
  homeAccountId: 'local-tester',
  localAccountId: 'local-tester',
  tenantId: '22222222-2222-4222-8222-222222222222',
  name: 'Local tester',
  username: 'local-tester@example.invalid',
  idTokenClaims: { oid: '99999999-9999-4999-8999-999999999999' },
}

export class InteractionRequiredAuthError extends Error {}

export class PublicClientApplication {
  constructor(config) { this.config = config }
  // Forget any earlier sign-out, so every page load starts signed in.
  async initialize() {
    sessionStorage.removeItem('ojpc.auth.signed-out')
    sessionStorage.removeItem('ojpc.auth.logout-seen')
    sessionStorage.removeItem('ojpc.auth.consent-request')
  }
  async handleRedirectPromise() { return null }
  // The app calls this when a session ends, including from another tab or the
  // Back button. Reload instead of leaving a sign-in page on screen.
  async clearCache() { window.location.assign('/login') }
  getAllAccounts() { return [account] }
  getActiveAccount() { return account }
  setActiveAccount() {}
  async acquireTokenSilent() { return { account, accessToken: 'local-testing', expiresOn: null } }
  async acquireTokenRedirect() { window.location.assign(this.config.auth.redirectUri) }
  async loginRedirect() { window.location.assign(this.config.auth.redirectUri) }
  async logoutRedirect({ postLogoutRedirectUri }) { window.location.assign(postLogoutRedirectUri) }
}
