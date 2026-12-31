/** Starts an isolated synthetic sandbox. The capability exists only in child environments. */
const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { readFileSync, existsSync } = require('node:fs')
const path = require('node:path')
const { parseEnv } = require('node:util')

const root = path.resolve(__dirname, '..', '..')

function checkLocalSettings(settings, inherited = {}) {
  if (settings.AUTH_MODE !== 'dev' || settings.APP_ENV !== 'development') {
    throw new Error('Local mode requires AUTH_MODE=dev and APP_ENV=development in both backend .env files. Run npm run setup:dev.')
  }
  for (const [name, required] of Object.entries({ AUTH_MODE: 'dev', APP_ENV: 'development', NODE_ENV: 'development' })) {
    if (inherited[name] && inherited[name] !== required) throw new Error(`Refusing local mode with ${name}=${inherited[name]}.`)
  }
  if (settings.OJPC_LOCAL_DEV_KEY || inherited.OJPC_LOCAL_DEV_KEY) {
    throw new Error('Do not configure OJPC_LOCAL_DEV_KEY. The local launcher generates it for each run.')
  }
}

function main() {
  if (process.argv.length > 2) throw new Error('dev:local accepts no host, port, or deployment overrides.')
  const processing = parseEnv(readFileSync(path.join(root, 'processing/.env'), 'utf8'))
  const submission = parseEnv(readFileSync(path.join(root, 'submission/.env'), 'utf8'))
  checkLocalSettings(processing, process.env)
  checkLocalSettings(submission, process.env)
  const capability = randomBytes(32).toString('hex')
  const shared = { AUTH_MODE: 'dev', APP_ENV: 'development', NODE_ENV: 'development',
    OJPC_LOCAL_DEV_KEY: capability, AUTH_CORS_ORIGINS: 'http://localhost:5173' }
  const children = []
  let stopping = false
  function signalChild(child, signal) {
    if (!child.pid) return
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(-child.pid, signal)
    } catch (error) { if (error.code !== 'ESRCH') console.error('Could not stop a development process:', error.message) }
  }
  function stop(code) {
    if (stopping) return
    stopping = true
    process.exitCode = code
    children.forEach((child) => signalChild(child, 'SIGTERM'))
    setTimeout(() => {
      children.forEach((child) => signalChild(child, 'SIGKILL'))
    }, 3000)
  }
  function start(name, executable, args, cwd, settings = {}) {
    const child = spawn(executable, args, { cwd, stdio: 'inherit',
      detached: process.platform !== 'win32', shell: process.platform === 'win32' && executable.endsWith('.cmd'),
      env: { ...process.env, ...settings, ...shared } })
    children.push(child)
    child.on('error', (error) => { console.error(`${name}: ${error.message}`); stop(1) })
    child.on('exit', (code) => {
      if (!stopping) { console.error(`${name} stopped; shutting down the local sandbox.`); stop(code || 1) }
    })
  }
  process.on('SIGINT', () => stop(0))
  process.on('SIGTERM', () => stop(0))
  const isWin = process.platform === 'win32'
  // Same choice as processing/scripts/run-processing-api.js: a repository .venv
  // when there is one, otherwise the Python that dev:all uses.
  const venvPython = path.join(root, '.venv', isWin ? 'Scripts/python.exe' : 'bin/python')
  const hasVenv = existsSync(venvPython)
  const python = hasVenv ? venvPython : (isWin ? 'py' : 'python3')
  const pythonArgs = isWin && !hasVenv ? ['-3'] : []
  console.log('LOCAL DEVELOPMENT ONLY — synthetic data; existing databases and live court services are isolated.')
  console.log('Open http://localhost:5173/login. Stop all three services with Ctrl+C. Sessions reset on restart.')
  start('Processing', python, [...pythonArgs, 'processing/scripts/run_processing_api.py'], root, processing)
  start('Submission', isWin ? 'mvnw.cmd' : './mvnw',
    ['spring-boot:run', '-Dspring-boot.run.profiles=dev'], path.join(root, 'submission'),
    { ...submission, SERVER_ADDRESS: '127.0.0.1', SERVER_PORT: '8080' })
  start('Frontend', process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1'],
    path.join(root, 'frontend'), { VITE_API_URL: '' })
}

module.exports = { checkLocalSettings }
if (require.main === module) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
