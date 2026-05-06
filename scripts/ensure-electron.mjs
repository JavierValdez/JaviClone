import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const require = createRequire(import.meta.url)

let electronPackagePath
try {
  electronPackagePath = require.resolve('electron/package.json')
} catch {
  console.warn('[ensure-electron] El paquete electron no esta instalado todavia.')
  process.exit(0)
}

const electronRoot = join(electronPackagePath, '..')
const pkg = require(electronPackagePath)
const distVersionPath = join(electronRoot, 'dist', 'version')
const pathTxtPath = join(electronRoot, 'path.txt')

const currentPlatformPath = (() => {
  switch (process.platform) {
    case 'darwin':
      return 'Electron.app/Contents/MacOS/Electron'
    case 'win32':
      return 'electron.exe'
    default:
      return 'electron'
  }
})()

function isInstalled() {
  try {
    const distVersion = readFileSync(distVersionPath, 'utf8').trim().replace(/^v/, '')
    const platformPath = readFileSync(pathTxtPath, 'utf8').trim()
    return distVersion === pkg.version && platformPath === currentPlatformPath
  } catch {
    return false
  }
}

if (isInstalled()) {
  process.exit(0)
}

console.log('[ensure-electron] Runtime de Electron ausente o incompleto. Descargando...')

const result = spawnSync(process.execPath, [join(electronRoot, 'install.js')], {
  cwd: process.cwd(),
  stdio: 'inherit',
  env: process.env
})

if (result.status !== 0) {
  process.exit(result.status ?? 1)
}
