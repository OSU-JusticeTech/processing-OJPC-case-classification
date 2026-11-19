import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { localDevProxy } from '../scripts/local-dev-proxy.mjs'

const entraLoginUrl = {
  name: 'ojpc-local-entra-login-url',
  configureServer(server) {
    const { env } = server.config
    if (env.VITE_AUTH_REDIRECT_URI !== 'http://localhost:5173/auth/callback'
        || env.VITE_AUTH_LOGOUT_URI !== 'http://localhost:5173/login') return
    server.httpServer?.once('listening', () => {
      // Vite uses these URLs for both its terminal link and its open-browser shortcut.
      const urls = server.resolvedUrls
      if (urls) urls.local = urls.local.map((url) =>
        url === 'http://127.0.0.1:5173/' ? 'http://localhost:5173/' : url)
    })
  },
}

export default defineConfig(({ command, isPreview }) => {
  const localDev = localDevProxy(process.env, { command, isPreview })
  return {
  clearScreen: localDev ? false : undefined,
  // A non-secret build hint avoids probing unavailable APIs during normal
  // Microsoft-only development. Both backends still authorize every dev session.
  define: { __OJPC_LOCAL_DEV__: JSON.stringify(Boolean(localDev)) },
  plugins: [react(), localDev ? localDev.plugin : entraLoginUrl],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true, // Entra redirect URIs must match the configured origin exactly.
    // Processing API (Python) and Submission API (Spring Boot) share /api.
    // More specific /api/processing must come first.
    proxy: {
      '/api/processing': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        ...(localDev ? { configure: localDev.configure } : {}),
      },
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
        ...(localDev ? { configure: localDev.configure } : {}),
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './tests/setup.js',
    include: ['tests/**/*.test.{js,jsx}'],
    css: false,
    coverage: {
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/main.jsx', 'src/api/mocks/**'],
    },
  },
  }
})
