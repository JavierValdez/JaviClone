import { randomUUID } from 'node:crypto'
import Store from 'electron-store'
import type { ClonePlan, JobRecord, JobStatus } from '@shared/contracts'

interface JobStateSchema {
  jobs: JobRecord[]
}

export class JobStore {
  private readonly store = new Store<JobStateSchema>({
    name: 'javiclone-jobs',
    defaults: { jobs: [] }
  })

  list(): JobRecord[] {
    return this.store.get('jobs', []).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  get(jobId: string): JobRecord | undefined {
    return this.list().find((job) => job.id === jobId)
  }

  create(plan: ClonePlan): JobRecord {
    const now = new Date().toISOString()
    const job: JobRecord = {
      id: randomUUID(),
      plan,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      progressPercent: 0,
      message: 'Job en cola.',
      warnings: [],
      logLines: []
    }

    this.store.set('jobs', [job, ...this.list()])
    return job
  }

  patch(jobId: string, patch: Partial<JobRecord>): JobRecord {
    const jobs = this.list()
    const index = jobs.findIndex((job) => job.id === jobId)
    if (index < 0) {
      throw new Error(`No se encontro el job ${jobId}.`)
    }

    const nextJob: JobRecord = {
      ...jobs[index],
      ...patch,
      updatedAt: new Date().toISOString()
    }

    jobs[index] = nextJob
    this.store.set('jobs', jobs)
    return nextJob
  }

  updateProgress(
    jobId: string,
    status: JobStatus,
    message: string,
    progressPercent: number | null,
    logLine?: string
  ): JobRecord {
    const existing = this.get(jobId)
    if (!existing) {
      throw new Error(`No se encontro el job ${jobId}.`)
    }

    return this.patch(jobId, {
      status,
      message,
      progressPercent,
      logLines: logLine ? [...existing.logLines, logLine] : existing.logLines
    })
  }
}
