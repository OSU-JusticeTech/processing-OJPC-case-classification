/**
 * Cross-platform launcher for the Processing FastAPI server.
 * Used by frontend `npm run dev:processing-api` / `dev:all`.
 */
const { spawn } = require('child_process')
const path = require('path')
const { existsSync } = require('fs')

// This file lives at processing/scripts/, so the Processing service root is
// one level up and src/ sits beside this directory. The virtual environment,
// when there is one, is at the repository root.
const root = path.resolve(__dirname, '..')
const isWin = process.platform === 'win32'
const venvPython = path.join(root, '..', '.venv', isWin ? 'Scripts/python.exe' : 'bin/python')
const py = existsSync(venvPython) ? venvPython : (isWin ? 'py' : 'python3')
const runner = path.join(root, 'scripts', 'run_processing_api.py')
const args = isWin && !existsSync(venvPython) ? ['-3', runner] : [runner]

const child = spawn(py, args, {
  cwd: root,
  stdio: 'inherit',
  shell: isWin,
  env: { ...process.env, PYTHONPATH: path.join(root, 'src') },
})

child.on('exit', (code) => process.exit(code ?? 0))
