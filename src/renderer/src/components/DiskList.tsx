import type { DiskSummary } from '@shared/contracts'

function formatSize(sizeBytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = sizeBytes
  let index = 0
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024
    index += 1
  }
  return `${size.toFixed(size >= 100 || index === 0 ? 0 : 1)} ${units[index]}`
}

export function DiskList({
  title,
  disks,
  selectedDiskId,
  onSelect
}: {
  title: string
  disks: DiskSummary[]
  selectedDiskId?: string
  onSelect: (diskId: string) => void
}) {
  return (
    <section className="panel">
      <div className="panel-header">
        <h3>{title}</h3>
        <span>{disks.length} {disks.length === 1 ? 'disco' : 'discos'}</span>
      </div>
      <div className="disk-list">
        {disks.length === 0 ? <div className="empty-state">No hay discos compatibles disponibles.</div> : null}
        {disks.map((disk) => (
          <button
            key={disk.id}
            className={`disk-card ${selectedDiskId === disk.id ? 'is-selected' : ''}`}
            type="button"
            onClick={() => onSelect(disk.id)}
          >
            <div className="disk-card-head">
              <strong>{disk.model || disk.devicePath}</strong>
              <span>{formatSize(disk.sizeBytes)}</span>
            </div>
            <div className="disk-card-meta">
              <span>{disk.devicePath}</span>
              <span>{disk.scheme.toUpperCase()}</span>
              <span>{disk.kind}</span>
              {disk.isSystemDisk ? <span className="tag danger">Sistema activo</span> : null}
              {disk.isBitLockerProtected ? <span className="tag warning">BitLocker</span> : null}
            </div>
            {disk.warnings.length > 0 ? <p className="disk-warning">{disk.warnings[0]}</p> : null}
          </button>
        ))}
      </div>
    </section>
  )
}
