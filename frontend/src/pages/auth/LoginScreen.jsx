import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from './AuthContext.jsx'
import DisclaimerModal from './DisclaimerModal.jsx'
import './LoginScreen.css'

export default function LoginScreen() {
  const { login, isAuthenticating, authError } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showDisclaimer, setShowDisclaimer] = useState(false)

  // TODO(auth): credentials are still not checked. api/auth.js is a stub that
  // accepts any non-empty pair; swapping in a real POST /api/auth/login is the
  // remaining work. What this does do is record who is signed in, which is not
  // cosmetic: eligibility overrides are attributed to that email, and the
  // override controls stay disabled without one. Skipping login entirely left
  // a signed-in-looking session with no identity behind it.
  async function handleSubmit(e) {
    e.preventDefault()
    try {
      await login(email, password)
    } catch {
      // authError is already on screen; stay on the form.
      return
    }
    // Case Search is the landing page; Upload / form-fill stay on the shared nav.
    // After login, the disclaimer must be accepted before entering the app.
    setShowDisclaimer(true)
  }

  function handleAgree() {
    navigate('/processing')
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-logo" aria-hidden="true" />
          <h1>OJPC</h1>
          <p className="login-subtitle">Application Prep Tool</p>
        </div>

        <form onSubmit={handleSubmit} className="login-form" noValidate>
          <label htmlFor="email">OJPC Email</label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="jessica.r@ohiojpc.org"
            autoComplete="username"
          />

          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />

          <a
            href="#"
            className="login-forgot"
            onClick={(e) => e.preventDefault()}
          >
            Forgot password?
          </a>

          {authError && <p className="login-error">{authError}</p>}

          <button type="submit" disabled={isAuthenticating}>
            {isAuthenticating ? 'Signing In…' : 'Sign In'}
          </button>
        </form>

        <p className="login-footer">
          Access is restricted to authorized OJPC accounts.
          <br />
          Contact your administrator if you need access.
        </p>
      </div>
      {showDisclaimer && <DisclaimerModal onAgree={handleAgree} />}
    </div>
  )
}
