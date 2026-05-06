export type DiskScheme = 'gpt' | 'mbr' | 'apfs' | 'unknown'
export type DiskKind = 'basic' | 'dynamic' | 'storage-space' | 'unknown'
export type SupportedOs = 'windows' | 'macos' | 'linux' | 'unknown'
export type JobStatus =
  | 'queued'
  | 'validating'
  | 'snapshotting'
  | 'reading'
  | 'writing'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'canceled'
export type FlowKind = 'disk-to-image' | 'image-to-disk' | 'disk-to-disk'

export interface PartitionSummary {
  index: number
  devicePath: string
  name: string
  type: string
  fileSystem: string
  sizeBytes: number
  offsetBytes: number
  isBootable: boolean
  isSupported: boolean
}

export interface DiskSummary {
  id: string
  devicePath: string
  rawDevicePath?: string
  model: string
  serial: string
  sizeBytes: number
  system: SupportedOs
  scheme: DiskScheme
  kind: DiskKind
  isSystemDisk: boolean
  isBootDisk: boolean
  isRemovable: boolean
  isWritable: boolean
  isBitLockerProtected: boolean
  warnings: string[]
  partitions: PartitionSummary[]
}

export interface EncryptionSettings {
  enabled: boolean
  password?: string
}

export interface ClonePlan {
  flow: FlowKind
  sourceDiskId?: string
  targetDiskId?: string
  imagePath?: string
  imageOutputPath?: string
  expandTarget: boolean
  compressionLevel: 'none' | 'normal' | 'high'
  encryption: EncryptionSettings
}

export interface ImagePartitionEntry {
  index: number
  name: string
  type: string
  fileSystem: string
  sizeBytes: number
  offsetBytes: number
  payloadPath?: string
  checksumSha256?: string
}

export interface ImageManifest {
  schemaVersion: number
  appVersion: string
  createdAt: string
  source: {
    diskId: string
    model: string
    serial: string
    system: SupportedOs
    scheme: DiskScheme
    sizeBytes: number
  }
  encryption: {
    enabled: boolean
  }
  compression: {
    algorithm: 'none' | 'zstd'
    level: number
  }
  partitions: ImagePartitionEntry[]
  wholeDiskPayloadPath?: string
  wholeDiskChecksumSha256?: string
}

export interface JobRecord {
  id: string
  plan: ClonePlan
  status: JobStatus
  createdAt: string
  updatedAt: string
  progressPercent: number | null
  message: string
  error?: string
  warnings: string[]
  logLines: string[]
  result?: {
    imagePath?: string
    targetDiskId?: string
    sourceDiskId?: string
  }
}

export interface HelperProgressEvent {
  kind: 'progress'
  status: JobStatus
  message: string
  progressPercent: number | null
  logLine?: string
}

export interface HelperResultEvent {
  kind: 'result'
  status: Extract<JobStatus, 'completed' | 'failed' | 'canceled'>
  message: string
  error?: string
  result?: JobRecord['result']
}

export interface HelperInspectResult {
  manifest: ImageManifest
  layout: DiskSummary
}

export interface ApiResult<T> {
  ok: boolean
  data?: T
  error?: string
}
