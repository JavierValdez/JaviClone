import type { FlowKind, JobRecord, JobStatus } from '@shared/contracts'

const flowLabels: Record<FlowKind, string> = {
  'disk-to-image': 'Crear imagen',
  'image-to-disk': 'Restaurar imagen',
  'disk-to-disk': 'Clon directo'
}

const statusLabels: Record<JobStatus, string> = {
  queued: 'En cola',
  validating: 'Validando',
  snapshotting: 'Preparando copia',
  reading: 'Leyendo',
  writing: 'Escribiendo',
  verifying: 'Verificando',
  completed: 'Completado',
  failed: 'Falló',
  canceled: 'Cancelado'
}

export function JobConsole({
  jobs,
  activeJobId,
  onSelect
}: {
  jobs: JobRecord[]
  activeJobId: string | null
  onSelect: (jobId: string) => void
}) {
  const activeJob = jobs.find((job) => job.id === activeJobId) ?? jobs[0]

  return (
    <section className="panel job-panel">
      <div className="panel-header">
        <h3>Actividad</h3>
        <span>{jobs.length} {jobs.length === 1 ? 'proceso' : 'procesos'}</span>
      </div>

      <div className="job-list">
        {jobs.map((job) => (
          <button
            className={`job-summary ${activeJob?.id === job.id ? 'is-selected' : ''}`}
            key={job.id}
            type="button"
            onClick={() => onSelect(job.id)}
          >
            <div>
              <strong>{flowLabels[job.plan.flow]}</strong>
              <small>{new Date(job.createdAt).toLocaleString()}</small>
            </div>
            <span className={`status-pill status-${job.status}`}>{statusLabels[job.status]}</span>
          </button>
        ))}
      </div>

      {activeJob ? (
        <div className="job-details">
          <div className="job-progress">
            <div className="job-progress-bar">
              <div style={{ width: `${activeJob.progressPercent ?? 0}%` }} />
            </div>
            <span>{activeJob.progressPercent ?? 0}%</span>
          </div>

          <p className="job-message">{activeJob.message}</p>
          {activeJob.error ? <p className="job-error">{activeJob.error}</p> : null}
          {activeJob.warnings.length > 0 ? (
            <ul className="simple-list">
              {activeJob.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          <pre className="log-console">{activeJob.logLines.slice(-20).join('\n') || 'Sin registros todavía.'}</pre>
        </div>
      ) : (
        <div className="empty-state">Todavía no hay procesos iniciados.</div>
      )}
    </section>
  )
}
