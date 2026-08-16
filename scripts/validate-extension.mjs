import { createHash } from 'node:crypto'
import { readFile, access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const extension = resolve(root, 'extension')
const manifest = JSON.parse(await readFile(resolve(extension, 'manifest.json'), 'utf8'))
const requiredFiles = [
  'service-worker.js', 'content-script.js', 'options.html', 'options.js',
  'popup.html', 'popup.js', 'demo.html', 'demo.js', 'ui.css', 'demo.css',
]

for (const file of requiredFiles) await access(resolve(extension, file), constants.R_OK)
if (manifest.manifest_version !== 3) throw new Error('extension must use Manifest V3')
if (manifest.minimum_chrome_version !== '144') throw new Error('minimum Chrome version must document the local-network baseline')

const forbiddenPermissions = new Set(['tabs', 'cookies', 'webRequest', 'history', '<all_urls>'])
const declared = [...(manifest.permissions ?? []), ...(manifest.host_permissions ?? [])]
for (const permission of declared) {
  if (forbiddenPermissions.has(permission)) throw new Error(`forbidden broad permission: ${permission}`)
}
if (JSON.stringify(manifest.content_scripts?.[0]?.matches) !== JSON.stringify(['https://www.youtube.com/*'])) {
  throw new Error('content script scope must remain YouTube-only')
}
if (JSON.stringify(manifest.host_permissions) !== JSON.stringify(['http://127.0.0.1/*'])) {
  throw new Error('host permission must remain loopback-only')
}

const publicKey = Buffer.from(manifest.key, 'base64')
const hex = createHash('sha256').update(publicKey).digest('hex').slice(0, 32)
const extensionId = [...hex].map(char => String.fromCharCode(97 + Number.parseInt(char, 16))).join('')
const pluginSource = await readFile(resolve(root, 'src', 'index.ts'), 'utf8')
if (!pluginSource.includes(`chrome-extension://${extensionId}`)) {
  throw new Error('plugin origin and manifest extension ID differ')
}

for (const file of requiredFiles.filter(file => file.endsWith('.js'))) {
  const path = resolve(extension, file)
  const source = await readFile(path, 'utf8')
  if (/\beval\s*\(|\bnew\s+Function\s*\(/u.test(source)) throw new Error(`remote-code primitive found in ${file}`)
  const checked = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' })
  if (checked.status !== 0) throw new Error(`${file} failed syntax check: ${checked.stderr}`)
}

console.log(`extension validation passed (ID ${extensionId}, ${requiredFiles.length} files)`)
