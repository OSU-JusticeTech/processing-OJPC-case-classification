import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true, // Entra redirect URIs must match the configured origin exactly.
    // Processing API (Python) and Submission API (Spring Boot) share /api.
    // Processing API (Python) and Submission upload API (Spring Boot) share /api.
    // More specific /api/processing must come first.
    proxy: {
      '/api/processing': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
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
})
