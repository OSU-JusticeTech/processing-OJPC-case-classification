// Used only by local/start.sh: the app's own config, with Microsoft's sign-in
// library swapped for a local stand-in and its wording taken off the screen.
import { fileURLToPath } from 'node:url'
import base from './vite.config.js'

const WORDING = [
  ['Sign in with a personal, work, or school Microsoft account.', 'Local testing. No account is needed.'],
  [/Microsoft sign-in verifies who you are\.[^'<]*/g, 'For testing on this computer only.'],
  ['Sign in with Microsoft to', 'Sign in to'],
  ["'Sign in with Microsoft'", "'Sign in'"],
  ['Sign out of Microsoft', 'Sign out'],
  ['Checking Microsoft sign-in', 'Opening the app'],
  ['Completing Microsoft sign-in', 'Opening the app'],
]

const NEEDS_JAVA = 'Spreadsheet upload and court PDFs are not available, because Java could not be set up. The start window says why.'

const localSignIn = {
  name: 'ojpc-local-sign-in',
  enforce: 'pre',
  transform(code, id) {
    if (!/\/src\/(pages\/auth\/|api\/auth\.js)/.test(id)) return null
    return { code: WORDING.reduce((text, [from, to]) => text.replaceAll(from, to), code), map: null }
  },
  configureServer(server) {
    if (process.env.OJPC_LOCAL_NO_JAVA !== '1') return
    // Without the Submission API its pages would not open at all, and the
    // Dashboard is the first page. Say who is signed in and refuse the rest.
    server.middlewares.use((req, res, next) => {
      const path = req.url.split('?')[0]
      if (!path.startsWith('/api/') || path.startsWith('/api/processing/')) return next()
      const isMe = path === '/api/auth/me'
      res.writeHead(isMe ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(isMe
        ? { tid: process.env.AUTH_OSU_TENANT_ID, oid: '99999999-9999-4999-8999-999999999999' }
        : { message: NEEDS_JAVA, detail: NEEDS_JAVA }))
    })
  },
}

export default async (env) => {
  const config = typeof base === 'function' ? await base(env) : base
  return {
    ...config,
    cacheDir: 'node_modules/.vite-local',
    plugins: [localSignIn, ...config.plugins],
    resolve: {
      ...config.resolve,
      alias: [{
        find: /^@azure\/msal-browser$/,
        replacement: fileURLToPath(new URL('./local/msal.js', import.meta.url)),
      }],
    },
  }
}
