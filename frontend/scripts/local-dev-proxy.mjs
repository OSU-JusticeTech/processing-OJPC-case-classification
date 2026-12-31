/** Server-only Vite boundary. Nothing in this file or the capability is bundled into the SPA. */
const ORIGIN = 'http://localhost:5173'
const local = (address) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)

export function verifyLocalBrowserRequest(req) {
  if (!local(req.socket?.remoteAddress) || req.headers.host !== 'localhost:5173') return false
  if (Object.keys(req.headers).some((name) => name === 'forwarded' || name.startsWith('x-forwarded-'))) return false
  if (req.headers.origin && req.headers.origin !== ORIGIN) return false
  if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return false
  if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== ORIGIN) return false
  return true
}

export function localDevProxy(env, { command, isPreview = false }) {
  if (env.AUTH_MODE !== 'dev') return null
  if (command !== 'serve' || isPreview || env.APP_ENV !== 'development' || env.NODE_ENV !== 'development'
      || !/^[0-9a-f]{64}$/.test(env.OJPC_LOCAL_DEV_KEY || '')) {
    throw new Error('Developer authentication requires npm run dev:local; it cannot run in a build, preview, or deployment.')
  }
  const key = env.OJPC_LOCAL_DEV_KEY
  const approvedRequests = new WeakSet()
  const plugin = {
    name: 'ojpc-local-development-boundary',
    configResolved(config) {
      if (config.server.host !== '127.0.0.1' || config.server.port !== 5173 || !config.server.strictPort
          || config.server.https || config.server.proxy?.['/api']?.target !== 'http://127.0.0.1:8080'
          || config.server.proxy?.['/api/processing']?.target !== 'http://127.0.0.1:8000') {
        throw new Error('The local sandbox must bind 127.0.0.1:5173 and proxy only the two loopback APIs.')
      }
    },
    configureServer(server) {
      // Vite normally advertises its binding IP, which this sandbox deliberately
      // rejects as a browser origin. Print the usable login URL instead.
      server.printUrls = () => server.config.logger.info('  Developer Login: http://localhost:5173/login\n')
      server.httpServer?.once('listening', () => {
        const address = server.httpServer.address()
        if (!address || address.address !== '127.0.0.1' || address.port !== 5173) {
          server.httpServer.close()
          throw new Error('Refusing a non-loopback developer UI listener.')
        }
      })
      server.middlewares.use((req, res, next) => {
        if (!verifyLocalBrowserRequest(req)) {
          res.writeHead(403, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
          res.end('Local development is available only at http://localhost:5173 without a tunnel or reverse proxy.')
          return
        }
        // Never forward a browser-supplied local capability, even on unrelated routes.
        delete req.headers['x-ojpc-local-dev']
        approvedRequests.add(req)
        next()
      })
    },
  }
  function configure(proxy) {
    proxy.on('proxyReq', (upstream, req) => {
      if (!approvedRequests.has(req)) {
        upstream.destroy(new Error('Unverified local development request.'))
        return
      }
      upstream.setHeader('Origin', ORIGIN)
      upstream.setHeader('X-OJPC-Local-Dev', key)
    })
  }
  return { plugin, configure }
}
