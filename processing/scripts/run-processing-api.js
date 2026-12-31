/**
 * Cross-platform launcher for the Processing FastAPI server.
 * Used by frontend `npm run dev:processing-api` / `dev:all`.
 */
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

// This file lives at processing/scripts/, so the Processing service root is
// one level up and src/ sits beside this directory.
const src = path.resolve(__dirname, '..', 'src')
const repo = path.resolve(__dirname, '..', '..')
const isWin = process.platform === 'win32'

/**
 * Prefer a virtual environment in the repository root.
 *
 * A Homebrew or system Python refuses `pip install` under PEP 668, so on
 * macOS the dependencies realistically live in a venv -- and then a bare
 * `python3` here starts an interpreter that cannot import fastapi. The
 * failure reads as a broken checkout rather than a missing venv, so look
 * for one instead. An activated venv already wins on PATH; this covers
 * running the npm script without activating.
 */
function interpreter() {
  const candidates = isWin
    ? [path.join(repo, '.venv', 'Scripts', 'python.exe'),
       path.join(repo, 'venv', 'Scripts', 'python.exe')]
    : [path.join(repo, '.venv', 'bin', 'python3'),
       path.join(repo, 'venv', 'bin', 'python3')]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { command: candidate, leadingArgs: [] }
    }
  }
  // No venv: whatever python3 is on PATH, which is right when the
  // dependencies are installed globally or a venv is already activated.
  return isWin
    ? { command: 'py', leadingArgs: ['-3'] }
    : { command: 'python3', leadingArgs: [] }
}

const { command, leadingArgs } = interpreter()
const args = [
  ...leadingArgs,
  // Loads processing/.env and, in Developer Mode, proves the socket is local.
  path.join(__dirname, 'run_processing_api.py'),
]

const child = spawn(command, args, {
  cwd: src,
  stdio: 'inherit',
  shell: isWin && command === 'py',
  env: { ...process.env, PYTHONPATH: src },
})

child.on('error', (error) => {
  console.error(
    `\nCould not start the Processing API with "${command}".\n` +
      `${error.message}\n\n` +
      'Create the environment first, from the repository root:\n' +
      '  python3 -m venv .venv\n' +
      '  .venv/bin/python -m pip install -r processing/requirements.txt\n',
  )
  process.exit(1)
})

child.on('exit', (code) => process.exit(code ?? 0))
