/**
 * Cross-platform launcher for the Processing FastAPI server.
 * Used by frontend `npm run dev:processing-api` / `dev:all`.
 */
const { spawn } = require('child_process')
const path = require('path')

// This file lives at processing/scripts/, so the Processing service root is
// one level up and src/ sits beside this directory.
const src = path.resolve(__dirname, '..', 'src')
const isWin = process.platform === 'win32'
const py = isWin ? 'py' : 'python3'
const args = isWin
  ? ['-3', '-m', 'uvicorn', 'api.server:app', '--reload', '--port', '8000']
  : ['-m', 'uvicorn', 'api.server:app', '--reload', '--port', '8000']

const child = spawn(py, args, {
  cwd: src,
  stdio: 'inherit',
  shell: isWin,
  env: { ...process.env, PYTHONPATH: src },
})

child.on('exit', (code) => process.exit(code ?? 0))
