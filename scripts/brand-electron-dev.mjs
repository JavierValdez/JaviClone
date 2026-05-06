import { existsSync, copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'

const APP_NAME = 'JaviClone'
const APP_ID = 'com.javiervaldez.javiclone.dev'

if (process.platform !== 'darwin') {
  process.exit(0)
}

const require = createRequire(import.meta.url)
const electronPackagePath = require.resolve('electron/package.json')
const electronRoot = dirname(electronPackagePath)
const electronAppPath = join(electronRoot, 'dist', 'Electron.app')
const plistPath = join(electronAppPath, 'Contents', 'Info.plist')
const sourceIconPath = join(process.cwd(), 'build', 'icon.icns')
const electronIconPath = join(electronAppPath, 'Contents', 'Resources', 'electron.icns')

if (!existsSync(plistPath)) {
  console.warn('[brand-electron-dev] No se encontro Electron.app para marcar el runtime de desarrollo.')
  process.exit(0)
}

function plistBuddy(...args) {
  return spawnSync('/usr/libexec/PlistBuddy', args, {
    stdio: 'ignore'
  })
}

function setPlistValue(key, type, value) {
  const setResult = plistBuddy('-c', `Set :${key} ${value}`, plistPath)
  if (setResult.status === 0) {
    return
  }

  plistBuddy('-c', `Add :${key} ${type} ${value}`, plistPath)
}

setPlistValue('CFBundleName', 'string', APP_NAME)
setPlistValue('CFBundleDisplayName', 'string', APP_NAME)
setPlistValue('CFBundleIdentifier', 'string', APP_ID)

if (existsSync(sourceIconPath)) {
  copyFileSync(sourceIconPath, electronIconPath)
}

spawnSync('/usr/bin/touch', [electronAppPath], { stdio: 'ignore' })
