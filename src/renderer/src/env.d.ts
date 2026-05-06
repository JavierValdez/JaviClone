import type { ClonePlan, JobRecord } from '@shared/contracts'

declare global {
  interface Window {
    cloneApp: {
      disks: {
        list: () => Promise<any>
      }
      images: {
        inspect: (path: string) => Promise<any>
        create: (plan: ClonePlan) => Promise<any>
        restore: (imagePath: string, targetDiskId: string, options: ClonePlan) => Promise<any>
      }
      clones: {
        runDirect: (plan: ClonePlan) => Promise<any>
      }
      jobs: {
        get: (jobId: string) => Promise<any>
        list: () => Promise<any>
        subscribe: (jobId: string, listener: (job: JobRecord) => void) => () => void
      }
      app: {
        elevateIfNeeded: () => Promise<any>
      }
      dialog: {
        pickDirectory: () => Promise<any>
        pickImageDirectory: () => Promise<any>
      }
    }
  }
}

export {}
