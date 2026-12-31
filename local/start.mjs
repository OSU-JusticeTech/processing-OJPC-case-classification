// Sets up and runs the app without Microsoft sign-in, on Mac and Windows.
// local/start.sh and "Start OJPC.bat" find or download a Node.js and run this.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const windows = process.platform === 'win32'
const at = (...parts) => path.join(root, ...parts)
const page = 'http://localhost:5173'
// The Stop files create this one.
const stopFile = at('local', 'stop.local')

function fail(message) {
  console.error(`\n${message}`)
  process.exit(1)
}
function run(command, args, cwd = root) {
  // npm on Windows is a .cmd file, which only a shell can start.
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: windows && command === 'npm' })
  if (result.status !== 0) fail(`"${command} ${args.join(' ')}" did not work. The reason is above.`)
}
const sameFile = (a, b) => existsSync(b) && readFileSync(a).equals(readFileSync(b))
const listening = (host, port) => new Promise((resolve) => {
  const socket = net.connect({ host, port })
  const done = (answer) => { socket.destroy(); resolve(answer) }
  socket.setTimeout(1000, () => done(false))
  socket.once('connect', () => done(true))
  socket.once('error', () => done(false))
})
const pause = () => new Promise((resolve) => setTimeout(resolve, 1000))
const answers = (url) => fetch(url).then((response) => response.ok, () => false)

const role = process.argv[2] || 'admin'
if (!['admin', 'attorney', 'rule_editor', 'staff'].includes(role)) fail('The role must be admin, attorney, rule_editor or staff.')
for (const port of [5173, 8000, 8080]) {
  if (await listening('127.0.0.1', port) || await listening('::1', port)) fail(`Port ${port} is in use. Stop the other copy of the app first.`)
}

// Python and Java come from the computer when it has the right ones. If not,
// these builds go into tools.local, in this folder. Nothing is installed on the
// computer itself. The checksums are the publishers' own.
const PYTHON = {
  release: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261026/',
  'win32-x64': ['cpython-3.13.18+20261026-x86_64-pc-windows-msvc-install_only_stripped.tar.gz', '7369f7a35f261222a6ac8b3a87c1c88eeebee8af945d85346202591a64038dd3'],
  'darwin-arm64': ['cpython-3.13.18+20261026-aarch64-apple-darwin-install_only_stripped.tar.gz', '8392b6ea51d94391befb2c31ebe75463f045d0b69dfcf5e1bb3234e1f5fa3405'],
  'darwin-x64': ['cpython-3.13.18+20261026-x86_64-apple-darwin-install_only_stripped.tar.gz', '7412c19d896c99431b74a18a5643e110449a7f9590fbab179c3e5ab27b9aa9e3'],
}
const JAVA = {
  release: 'https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/',
  'win32-x64': ['OpenJDK25U-jdk_x64_windows_hotspot_25.0.5.1_2.zip', '849d380ab0a64d9098e7d3a2de28beb73841c3b255c8284f019ccd8748c5eb5b'],
  'darwin-arm64': ['OpenJDK25U-jdk_aarch64_mac_hotspot_25.0.5.1_2.tar.gz', '248353ea41be39d5d2c1c67c7ce0ae4d1668966aacd0c5308464bc1be42f677b'],
  'darwin-x64': ['OpenJDK25U-jdk_x64_mac_hotspot_25.0.5.1_2.tar.gz', 'b4b96fb7b9babd1b4faab1238e1835d0d7dd77b0690d220643c749a9ac00db36'],
}

/** The folder of a downloaded tool. Throws, with a reason to show, if it cannot be had. */
async function download(name, builds) {
  const [file, sum] = builds[`${process.platform}-${process.arch}`] || []
  if (!file) throw new Error(`There is no ${name} download for this computer.`)
  const folder = at('tools.local', file.replace(/\.(tar\.gz|zip)$/, ''))
  if (existsSync(folder)) return folder
  mkdirSync(at('tools.local'), { recursive: true })
  const archive = at('tools.local', `${name}.download`)
  const hash = createHash('sha256')
  try {
    const response = await fetch(builds.release + encodeURIComponent(file))
    if (!response.ok) throw new Error(`the site answered ${response.status}`)
    const total = Number(response.headers.get('content-length'))
    let done = 0
    let shown = 0
    await pipeline(response.body, async function* (chunks) {
      for await (const chunk of chunks) {
        hash.update(chunk)
        done += chunk.length
        const percent = total ? Math.floor((done / total) * 10) * 10 : 0
        if (percent > shown) { shown = percent; console.log(`Downloading ${name}: ${percent}% of ${Math.round(total / 1e6)} MB`) }
        yield chunk
      }
    }, createWriteStream(archive))
  } catch (error) {
    throw new Error(`${name} could not be downloaded (${error.cause?.message || error.message}). Check the internet connection. A company network may be blocking github.com.`)
  }
  if (hash.digest('hex') !== sum) {
    rmSync(archive, { force: true })
    throw new Error(`The ${name} download was damaged or changed on the way, so it was not used. Try again.`)
  }
  console.log(`Unpacking ${name}...`)
  const unpacking = `${folder}.unpacking`
  rmSync(unpacking, { recursive: true, force: true })
  mkdirSync(unpacking)
  // Windows has its own tar, which also reads zip files.
  const tar = windows ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar'
  if (spawnSync(tar, ['-xf', archive, '-C', unpacking, '--strip-components=1'], { stdio: 'inherit' }).status !== 0) {
    throw new Error(`${name} could not be unpacked.`)
  }
  renameSync(unpacking, folder)
  rmSync(archive, { force: true })
  return folder
}

// Scanned documents need a 64-bit Python from 3.11 to 3.14.
const GOOD_PYTHON = 'import sys; sys.exit(not ((3, 11) <= sys.version_info[:2] < (3, 15) and sys.maxsize > 2**32))'
const works = (command, args) => spawnSync(command, args, { stdio: 'ignore' }).status === 0
async function findPython() {
  // OJPC_LOCAL_OWN_TOOLS=1 is for testing the downloads on a computer that has these.
  const versions = process.env.OJPC_LOCAL_OWN_TOOLS === '1' ? [] : ['3.13', '3.12', '3.14', '3.11']
  const choices = windows ? versions.map((v) => ['py', `-${v}`]) : versions.map((v) => [`python${v}`])
  if (versions.length) choices.push([windows ? 'python' : 'python3'])
  const found = choices.find(([command, ...args]) => works(command, [...args, '-c', GOOD_PYTHON]))
  if (found) return found
  const folder = await download('Python', PYTHON)
  if (!windows) return [path.join(folder, 'bin', 'python3')]
  const own = path.join(folder, 'python.exe')
  // The document reader needs Microsoft's C++ files, which a new PC may not have.
  if (!existsSync(path.join(folder, 'msvcp140.dll'))) run(own, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', 'msvc-runtime==14.51.36231'])
  return [own]
}
/** A Java 25 or newer that can also compile, or null. */
async function findJava() {
  const homes = [process.env.JAVA_HOME]
  if (process.platform === 'darwin') homes.push(spawnSync('/usr/libexec/java_home', ['-v', '25+'], { encoding: 'utf8' }).stdout?.trim())
  const suitable = process.env.OJPC_LOCAL_OWN_TOOLS !== '1' && homes.find((home) => {
    if (!home || !existsSync(path.join(home, 'bin', windows ? 'javac.exe' : 'javac')) || !existsSync(path.join(home, 'release'))) return false
    return Number(/JAVA_VERSION="(\d+)/.exec(readFileSync(path.join(home, 'release'), 'utf8'))?.[1]) >= 25
  })
  if (suitable) return suitable
  try {
    const folder = await download('Java', JAVA)
    return windows ? folder : path.join(folder, 'Contents', 'Home')
  } catch (error) {
    console.log(error.message)
    return null
  }
}

const python = at('.venv', windows ? 'Scripts/python.exe' : 'bin/python')
// It stops working if this folder is moved, so make it again then.
if (!works(python, ['-c', 'pass'])) {
  rmSync(at('.venv'), { recursive: true, force: true })
  const [command, ...args] = await findPython().catch((error) => fail(error.message))
  run(command, [...args, '-m', 'venv', '.venv'])
}
const javaHome = await findJava()
// Reinstall packages only when the list of them has changed.
const requirements = at('processing', 'requirements.txt')
const installedRequirements = at('.venv', 'installed-requirements.txt')
if (!sameFile(requirements, installedRequirements)) {
  console.log('Installing Python packages. This can take a few minutes the first time.')
  run(python, ['-m', 'pip', 'install', '-q', '-r', requirements])
  copyFileSync(requirements, installedRequirements)
}
const lock = at('frontend', 'package-lock.json')
const installedLock = at('frontend', 'node_modules', 'installed-lock.json')
if (!sameFile(lock, installedLock)) {
  run('npm', ['ci', '--no-fund', '--no-audit'], at('frontend'))
  copyFileSync(lock, installedLock)
}

// Made-up IDs. They satisfy the app's settings checks; Microsoft is never contacted.
const spa = '33333333-3333-4333-8333-333333333333'
const processingApi = '44444444-4444-4444-8444-444444444444'
const submissionApi = '55555555-5555-4555-8555-555555555555'
const env = {
  ...process.env,
  ...(javaHome ? { JAVA_HOME: javaHome, MAVEN_USER_HOME: at('tools.local', 'maven') } : {}),
  OJPC_LOCAL_ROLE: role,
  OJPC_LOCAL_NO_JAVA: '',
  AUTH_MODE: 'entra',
  AUTH_OJPC_TENANT_ID: '11111111-1111-4111-8111-111111111111',
  AUTH_OSU_TENANT_ID: '22222222-2222-4222-8222-222222222222',
  AUTH_SPA_CLIENT_ID: spa,
  PROCESSING_API_AUDIENCE: processingApi,
  SUBMISSION_API_AUDIENCE: submissionApi,
  AUTH_REQUIRED_SCOPE: 'access_as_user',
  AUTH_APPROVED_PERSONAL_USERS: '',
  AUTH_CORS_ORIGINS: page,
  VITE_ENTRA_CLIENT_ID: spa,
  VITE_PROCESSING_API_SCOPE: `api://${processingApi}/access_as_user`,
  VITE_SUBMISSION_API_SCOPE: `api://${submissionApi}/access_as_user`,
  VITE_AUTH_REDIRECT_URI: `${page}/auth/callback`,
  VITE_AUTH_LOGOUT_URI: `${page}/login`,
  VITE_API_URL: '',
  VITE_PROCESSING_API_URL: '',
  VITE_SUBMISSION_API_URL: '',
}

const children = []
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  for (const { pid } of children) {
    if (!pid) continue
    // Each part starts helpers of its own, so end the whole tree.
    if (windows) spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else { try { process.kill(-pid, 'SIGTERM') } catch { /* Already gone. */ } }
  }
  rmSync(stopFile, { force: true })
  console.log(code ? '\nThe app stopped because one part of it ended. The reason is above.' : '\nThe app has stopped. You can close this window.')
  process.exit(code)
}
function start(command, args, cwd, extra = {}, { shell = false, optional = false } = {}) {
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], shell, detached: !windows, env: { ...env, ...extra } })
  child.optional = optional
  children.push(child)
  const ended = () => { child.failed = true; if (!child.optional) stop(1) }
  child.on('error', (error) => { console.error(error.message); ended() })
  child.on('exit', ended)
  return child
}
// SIGHUP is the window being closed.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(0))
rmSync(stopFile, { force: true })
setInterval(() => { if (existsSync(stopFile)) stop(0) }, 500)

start(python, [at('local', 'processing_api.py')], root)
// The page asks the Submission API who is signed in, so it has to be up first.
// If it cannot run, the page answers for it and everything else still works.
if (javaHome) {
  console.log('Starting spreadsheet upload and court PDFs. This can take a few minutes the first time.')
  const submission = start(windows ? 'mvnw.cmd' : 'sh', [...(windows ? [] : ['mvnw']), '-q', '-Dmaven.repo.local=../tools.local/m2',
    'spring-boot:run', '-Dspring-boot.run.profiles=dev,local-no-sign-in'], at('submission'), { SERVER_ADDRESS: '127.0.0.1', SERVER_PORT: '8080' }, { shell: windows, optional: true })
  while (submission.exitCode === null && !submission.failed && !(await answers('http://127.0.0.1:8080/api/health'))) await pause()
  submission.optional = false
  if (submission.exitCode !== null || submission.failed) env.OJPC_LOCAL_NO_JAVA = '1'
} else env.OJPC_LOCAL_NO_JAVA = '1'
if (env.OJPC_LOCAL_NO_JAVA) console.log('Spreadsheet upload and court PDFs will not work, because Java could not be set up. Everything else will.')
start(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'vite.local.config.js', '--strictPort'], at('frontend'))

console.log(`No Microsoft sign-in, for testing on this computer only. Role: ${role}. Open ${page}`)
console.log(`Searches go to ${process.env.OJPC_CLERK_BASE_URL || 'the real Clerk site'}. To stop, press Ctrl+C or double-click the Stop OJPC file.`)
while (!(await answers('http://localhost:8000/api/processing/health') && await answers(page))) {
  await pause()
}
console.log(`Ready: ${page}`)
if (process.env.OJPC_LOCAL_NO_BROWSER !== '1') {
  if (windows) spawn('cmd', ['/c', 'start', '', page], { stdio: 'ignore' })
  else spawn('open', [page], { stdio: 'ignore' }).on('error', () => {})
}
