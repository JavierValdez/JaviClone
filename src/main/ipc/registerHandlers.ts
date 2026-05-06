import { dialog, ipcMain, type BrowserWindow } from 'electron'
import type { ApiResult, ClonePlan, HelperResultEvent, JobRecord } from '@shared/contracts'
import { validateClonePlan } from '@shared/validation'
import { IPC_CHANNELS } from './channels'
import { inspectImage, listDisks, runJob } from '../services/helperClient'
import { JobStore } from '../services/jobStore'

function ok<T>(data: T): ApiResult<T> {
  return { ok: true, data }
}

function fail<T>(error: string): ApiResult<T> {
  return { ok: false, error }
}

async function startHelperBackedJob(
  getMainWindow: () => BrowserWindow | null,
  jobStore: JobStore,
  helperCommand: 'create-image' | 'restore-image' | 'direct-clone',
  job: JobRecord,
  input: unknown
): Promise<void> {
  const sendJob = (nextJob: JobRecord) => {
    const mainWindow = getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.webContents.send(IPC_CHANNELS.jobsUpdated, nextJob)
  }

  sendJob(job)

  try {
    const finalEvent = await runJob(helperCommand, input, (event) => {
      if (event.kind === 'progress') {
        const nextJob = jobStore.updateProgress(
          job.id,
          event.status,
          event.message,
          event.progressPercent,
          event.logLine
        )
        sendJob(nextJob)
      }
    })

    const existing = jobStore.get(job.id)
    const nextJob = jobStore.patch(job.id, {
      status: finalEvent.status,
      message: finalEvent.message,
      error: finalEvent.error,
      result: finalEvent.result,
      progressPercent: finalEvent.status === 'completed' ? 100 : existing?.progressPercent ?? null
    })
    sendJob(nextJob)
  } catch (error) {
    const existing = jobStore.get(job.id)
    const errorMessage = error instanceof Error ? error.message : 'Error desconocido.'
    const nextJob = jobStore.patch(job.id, {
      status: 'failed',
      message: 'El helper nativo fallo.',
      error: errorMessage,
      logLines: [...(existing?.logLines ?? []), errorMessage]
    })
    sendJob(nextJob)
  }
}

export function registerHandlers(getMainWindow: () => BrowserWindow | null, jobStore: JobStore): void {
  ipcMain.handle(IPC_CHANNELS.disksList, async () => {
    try {
      return ok(await listDisks())
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'No se pudieron listar los discos.')
    }
  })

  ipcMain.handle(IPC_CHANNELS.imagesInspect, async (_event, path: string) => {
    try {
      return ok(await inspectImage(path))
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'No se pudo inspeccionar la imagen.')
    }
  })

  ipcMain.handle(IPC_CHANNELS.imagesCreate, async (_event, plan: ClonePlan) => {
    try {
      const disks = await listDisks()
      const validation = validateClonePlan(plan, disks)
      if (!validation.valid) {
        return fail<JobRecord>(validation.errors.join(' '))
      }

      let job = jobStore.create(plan)
      job = jobStore.patch(job.id, { warnings: validation.warnings, message: 'Validacion completada.' })
      void startHelperBackedJob(getMainWindow, jobStore, 'create-image', job, { plan, disks })
      return ok(job)
    } catch (error) {
      return fail<JobRecord>(error instanceof Error ? error.message : 'No se pudo iniciar la imagen.')
    }
  })

  ipcMain.handle(IPC_CHANNELS.imagesRestore, async (_event, imagePath: string, targetDiskId: string, options: ClonePlan) => {
    try {
      const plan: ClonePlan = {
        ...options,
        flow: 'image-to-disk',
        imagePath,
        targetDiskId
      }
      const disks = await listDisks()
      const validation = validateClonePlan(plan, disks)
      if (!validation.valid) {
        return fail<JobRecord>(validation.errors.join(' '))
      }

      let job = jobStore.create(plan)
      job = jobStore.patch(job.id, { warnings: validation.warnings, message: 'Validacion completada.' })
      void startHelperBackedJob(getMainWindow, jobStore, 'restore-image', job, { plan, disks })
      return ok(job)
    } catch (error) {
      return fail<JobRecord>(error instanceof Error ? error.message : 'No se pudo iniciar la restauracion.')
    }
  })

  ipcMain.handle(IPC_CHANNELS.clonesRunDirect, async (_event, plan: ClonePlan) => {
    try {
      const disks = await listDisks()
      const validation = validateClonePlan(plan, disks)
      if (!validation.valid) {
        return fail<JobRecord>(validation.errors.join(' '))
      }

      let job = jobStore.create(plan)
      job = jobStore.patch(job.id, { warnings: validation.warnings, message: 'Validacion completada.' })
      void startHelperBackedJob(getMainWindow, jobStore, 'direct-clone', job, { plan, disks })
      return ok(job)
    } catch (error) {
      return fail<JobRecord>(error instanceof Error ? error.message : 'No se pudo iniciar la clonacion.')
    }
  })

  ipcMain.handle(IPC_CHANNELS.jobsGet, (_event, jobId: string) => {
    const job = jobStore.get(jobId)
    return job ? ok(job) : fail<JobRecord>('No se encontro el job solicitado.')
  })

  ipcMain.handle(IPC_CHANNELS.jobsList, () => ok(jobStore.list()))

  ipcMain.handle(IPC_CHANNELS.appElevateIfNeeded, () =>
    ok({
      platform: process.platform,
      elevated: process.platform === 'win32' ? false : typeof process.getuid === 'function' ? process.getuid() === 0 : false,
      supported: true,
      note: 'La elevacion interactiva final se aplicara en el helper nativo por operacion.'
    })
  )

  ipcMain.handle(IPC_CHANNELS.dialogPickDirectory, async () => {
    const mainWindow = getMainWindow()
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })

    return result.canceled || result.filePaths.length === 0 ? ok<string | null>(null) : ok(result.filePaths[0])
  })

  ipcMain.handle(IPC_CHANNELS.dialogPickImage, async () => {
    const mainWindow = getMainWindow()
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })

    return result.canceled || result.filePaths.length === 0 ? ok<string | null>(null) : ok(result.filePaths[0])
  })
}
