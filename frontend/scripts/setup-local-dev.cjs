/** Prepare ignored local settings; never create or persist an authentication secret. */
const { existsSync, readFileSync, writeFileSync, chmodSync } = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..', '..')
const disable = process.argv.includes('--disable')
if (process.argv.slice(2).some((arg) => arg !== '--disable')) {
  throw new Error('Usage: node scripts/setup-local-dev.cjs [--disable]')
}
function setValue(content, name, value) {
  const pattern = new RegExp(`^${name}=.*$`, 'm')
  return pattern.test(content) ? content.replace(pattern, `${name}=${value}`)
    : `${content.trimEnd()}\n${name}=${value}\n`
}
for (const directory of [path.join(root, 'processing'), path.join(root, 'submission'), path.join(root, 'frontend')]) {
  const target = path.join(directory, '.env')
  let content = readFileSync(existsSync(target) ? target : `${target}.example`, 'utf8')
  if (directory !== path.join(root, 'frontend')) {
    content = setValue(content, 'AUTH_MODE', disable ? 'entra' : 'dev')
    content = setValue(content, 'APP_ENV', disable ? 'production' : 'development')
  }
  writeFileSync(target, content, { mode: 0o600 })
  chmodSync(target, 0o600)
  console.log(`Prepared ${path.relative(root, target)} (existing Microsoft settings preserved).`)
}
console.log(disable
  ? 'Developer login disabled. Stop dev:local, configure Microsoft, then run npm run dev:all.'
  : 'Synthetic local mode enabled. Stop existing servers, then run npm run dev:local. No Microsoft credentials needed.')
