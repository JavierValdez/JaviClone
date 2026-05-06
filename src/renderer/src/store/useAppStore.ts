import { create } from 'zustand'
import type { ClonePlan, DiskSummary, HelperInspectResult, JobRecord } from '@shared/contracts'

interface AppState {
  disks: DiskSummary[]
  jobs: JobRecord[]
  activeJobId: string | null
  flow: ClonePlan['flow']
  plan: ClonePlan
  inspectedImage: HelperInspectResult | null
  setDisks: (disks: DiskSummary[]) => void
  setJobs: (jobs: JobRecord[]) => void
  upsertJob: (job: JobRecord) => void
  setActiveJobId: (jobId: string | null) => void
  setFlow: (flow: ClonePlan['flow']) => void
  updatePlan: (patch: Partial<ClonePlan>) => void
  setInspectedImage: (image: HelperInspectResult | null) => void
}

const defaultPlan: ClonePlan = {
  flow: 'disk-to-image',
  expandTarget: true,
  compressionLevel: 'normal',
  encryption: { enabled: false }
}

export const useAppStore = create<AppState>((set) => ({
  disks: [],
  jobs: [],
  activeJobId: null,
  flow: defaultPlan.flow,
  plan: defaultPlan,
  inspectedImage: null,
  setDisks: (disks) => set({ disks }),
  setJobs: (jobs) => set({ jobs }),
  upsertJob: (job) =>
    set((state) => {
      const existing = state.jobs.findIndex((entry) => entry.id === job.id)
      if (existing === -1) {
        return { jobs: [job, ...state.jobs] }
      }

      const nextJobs = [...state.jobs]
      nextJobs[existing] = job
      return { jobs: nextJobs }
    }),
  setActiveJobId: (activeJobId) => set({ activeJobId }),
  setFlow: (flow) =>
    set((state) => ({
      flow,
      plan: {
        ...state.plan,
        flow
      }
    })),
  updatePlan: (patch) =>
    set((state) => ({
      plan: {
        ...state.plan,
        ...patch,
        encryption: patch.encryption
          ? { ...state.plan.encryption, ...patch.encryption }
          : state.plan.encryption
      }
    })),
  setInspectedImage: (inspectedImage) => set({ inspectedImage })
}))
