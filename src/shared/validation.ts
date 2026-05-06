import type { ClonePlan, DiskSummary } from './contracts'

export interface ValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
}

export function validateClonePlan(plan: ClonePlan, disks: DiskSummary[]): ValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  const source = plan.sourceDiskId ? disks.find((disk) => disk.id === plan.sourceDiskId) : undefined
  const target = plan.targetDiskId ? disks.find((disk) => disk.id === plan.targetDiskId) : undefined

  if (plan.flow !== 'image-to-disk' && !source) {
    errors.push('Debes seleccionar un disco origen valido.')
  }

  if (plan.flow !== 'disk-to-image' && !target) {
    errors.push('Debes seleccionar un disco destino valido.')
  }

  if (plan.flow === 'disk-to-image' && !plan.imageOutputPath) {
    errors.push('Debes indicar la carpeta de salida para la imagen.')
  }

  if (plan.flow === 'image-to-disk' && !plan.imagePath) {
    errors.push('Debes indicar la ruta de la imagen a restaurar.')
  }

  if (plan.flow === 'disk-to-disk' && source && target && source.id === target.id) {
    errors.push('El disco origen y el destino no pueden ser el mismo.')
  }

  if (target?.isSystemDisk) {
    errors.push('No se permite escribir sobre el disco actualmente arrancado.')
  }

  if (source?.isBitLockerProtected || target?.isBitLockerProtected) {
    errors.push('BitLocker debe estar suspendido o desactivado antes de iniciar.')
  }

  if (source && source.kind !== 'basic') {
    errors.push('Solo se soportan discos basicos en v1.')
  }

  if (target && target.kind !== 'basic') {
    errors.push('El disco destino debe ser basico en v1.')
  }

  if (source && target && target.sizeBytes < source.sizeBytes) {
    errors.push('El disco destino debe ser igual o mayor que el origen.')
  }

  if (source?.system === 'macos' && source.isSystemDisk) {
    errors.push('En macOS v1 solo se soportan discos externos o no activos.')
  }

  if (source && source.scheme === 'unknown') {
    warnings.push('El esquema del disco origen no pudo determinarse con seguridad.')
  }

  if (plan.expandTarget && source && source.scheme !== 'gpt') {
    warnings.push('La expansion automatica esta optimizada para layouts GPT basicos.')
  }

  if (plan.encryption.enabled && !plan.encryption.password) {
    errors.push('Debes proporcionar una contrasena para cifrar la imagen.')
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  }
}
