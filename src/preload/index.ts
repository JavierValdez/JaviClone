import { contextBridge, ipcRenderer } from 'electron'
import type { ClonePlan, JobRecord } from '@shared/contracts'
import { IPC_CHANNELS } from '../main/ipc/channels'

const unsubscribeOn = <T>(channel: string, listener: (payload: T) => void) => {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T) => {
    listener(payload)
  }

  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const cloneApp = {
  disks: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.disksList)
  },
  images: {
    inspect: (path: string) => ipcRenderer.invoke(IPC_CHANNELS.imagesInspect, path),
    create: (plan: ClonePlan) => ipcRenderer.invoke(IPC_CHANNELS.imagesCreate, plan),
    restore: (imagePath: string, targetDiskId: string, options: ClonePlan) =>
      ipcRenderer.invoke(IPC_CHANNELS.imagesRestore, imagePath, targetDiskId, options)
  },
  clones: {
    runDirect: (plan: ClonePlan) => ipcRenderer.invoke(IPC_CHANNELS.clonesRunDirect, plan)
  },
  jobs: {
    get: (jobId: string) => ipcRenderer.invoke(IPC_CHANNELS.jobsGet, jobId),
    list: () => ipcRenderer.invoke(IPC_CHANNELS.jobsList),
    subscribe: (jobId: string, listener: (job: JobRecord) => void) =>
      unsubscribeOn<JobRecord>(IPC_CHANNELS.jobsUpdated, (job) => {
        if (job.id === jobId) {
          listener(job)
        }
      })
  },
  app: {
    elevateIfNeeded: () => ipcRenderer.invoke(IPC_CHANNELS.appElevateIfNeeded)
  },
  dialog: {
    pickDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.dialogPickDirectory),
    pickImageDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.dialogPickImage)
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('cloneApp', cloneApp)
  } catch (error) {
    console.error('No se pudo exponer cloneApp en el renderer.', error)
  }
} else {
  ;(globalThis as typeof globalThis & { cloneApp: typeof cloneApp }).cloneApp = cloneApp
}
