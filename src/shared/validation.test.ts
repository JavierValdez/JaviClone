import { describe, expect, it } from 'vitest'
import type { ClonePlan, DiskSummary } from './contracts'
import { validateClonePlan } from './validation'

function makeDisk(overrides: Partial<DiskSummary> = {}): DiskSummary {
  return {
    id: 'disk-a',
    devicePath: '/dev/disk4',
    rawDevicePath: '/dev/rdisk4',
    model: 'Sample Disk',
    serial: 'ABC123',
    sizeBytes: 1_000_000,
    system: 'windows',
    scheme: 'gpt',
    kind: 'basic',
    isSystemDisk: false,
    isBootDisk: false,
    isRemovable: true,
    isWritable: true,
    isBitLockerProtected: false,
    warnings: [],
    partitions: [],
    ...overrides
  }
}

function makePlan(overrides: Partial<ClonePlan> = {}): ClonePlan {
  return {
    flow: 'disk-to-disk',
    sourceDiskId: 'disk-a',
    targetDiskId: 'disk-b',
    expandTarget: true,
    compressionLevel: 'normal',
    encryption: { enabled: false },
    ...overrides
  }
}

describe('validateClonePlan', () => {
  it('rejects same source and target disk', () => {
    const disks = [makeDisk()]
    const result = validateClonePlan(makePlan({ targetDiskId: 'disk-a' }), disks)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('El disco origen y el destino no pueden ser el mismo.')
  })

  it('rejects bitlocker protected disks', () => {
    const disks = [makeDisk({ isBitLockerProtected: true }), makeDisk({ id: 'disk-b', devicePath: '/dev/disk5' })]
    const result = validateClonePlan(makePlan(), disks)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('BitLocker debe estar suspendido o desactivado antes de iniciar.')
  })

  it('warns on non-gpt expansion', () => {
    const disks = [makeDisk({ scheme: 'mbr' }), makeDisk({ id: 'disk-b', devicePath: '/dev/disk5', sizeBytes: 2_000_000 })]
    const result = validateClonePlan(makePlan(), disks)
    expect(result.valid).toBe(true)
    expect(result.warnings).toContain('La expansion automatica esta optimizada para layouts GPT basicos.')
  })
})
