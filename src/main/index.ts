import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'
import { JobStore } from './services/jobStore'
import { registerHandlers } from './ipc/registerHandlers'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_NAME = 'JaviClone'

let mainWindow: BrowserWindow | null = null

process.title = APP_NAME
app.setName(APP_NAME)

function getAppIconPath(): string {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'

  if (app.isPackaged) {
    return path.join(process.resourcesPath, iconFile)
  }

  return path.join(__dirname, '../../build', iconFile)
}

function createMainWindow(appIconPath: string): BrowserWindow {
  const window = new BrowserWindow({
    width: 1480,
    height: 980,
    minWidth: 1240,
    minHeight: 760,
    backgroundColor: '#11161c',
    title: APP_NAME,
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`)
  })
  window.webContents.on('did-fail-load', (_event, code, description, validatedUrl) => {
    console.error(`[renderer:did-fail-load] ${code} ${description} ${validatedUrl}`)
  })
  window.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error(`[renderer:preload-error] ${preloadPath}`, error)
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[renderer:gone]', details)
  })
  window.webContents.on('did-finish-load', () => {
    console.log('[renderer] did-finish-load')
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = null
    }
  })

  return window
}

app.whenReady().then(() => {
  app.setName(APP_NAME)
  app.setAppUserModelId('com.javiervaldez.javiclone')
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion()
  })
  const appIconPath = getAppIconPath()

  if (process.platform === 'darwin') {
    app.dock.setIcon(appIconPath)
  }

  const jobStore = new JobStore()
  mainWindow = createMainWindow(appIconPath)
  registerHandlers(() => mainWindow, jobStore)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow(appIconPath)
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
