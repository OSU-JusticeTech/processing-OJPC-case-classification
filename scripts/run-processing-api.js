/**
 * Cross-platform launcher for the Processing FastAPI server.
 * Used by frontend `npm run dev:processing-api` / `dev:all`.
 */
const { spawn } = require('child_process')
const path = require('path')
const { existsSync } = require('fs')

const root = path.resolve(__dirname, '..')
const src = path.join(root, 'src')
const isWin = process.platform === 'win32'
const venvPython = path.join(root, '.venv', isWin ? 'Scripts/python.exe' : 'bin/python')
const py = existsSync(venvPython) ? venvPython : (isWin ? 'py' : 'python3')
const args = isWin && !existsSync(venvPython)
  ? ['-3', '-m', 'uvicorn', 'api_server:app', '--reload', '--port', '8000']
  : ['-m', 'uvicorn', 'api_server:app', '--reload', '--port', '8000']
const envFile = path.join(root, '.env')
if (existsSync(envFile)) args.push('--env-file', envFile)

const child = spawn(py, args, {
  cwd: src,
  stdio: 'inherit',
  shell: isWin,
  env: { ...process.env, PYTHONPATH: src },
})

child.on('exit', (code) => process.exit(code ?? 0))
