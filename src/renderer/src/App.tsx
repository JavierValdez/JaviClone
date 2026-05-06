import { useEffect, useRef, useState } from 'react'
import type { ClonePlan, DiskSummary, HelperInspectResult, JobRecord } from '@shared/contracts'
import { unwrapApiResult } from './lib/api'
import { FlowTabs } from './components/FlowTabs'
import { DiskList } from './components/DiskList'
import { JobConsole } from './components/JobConsole'
import { JaviCloneLogo } from './components/JaviCloneLogo'
import { useAppStore } from './store/useAppStore'

function partitionSummaryLabel(partitions: number): string {
  return partitions === 1 ? '1 partición' : `${partitions} particiones`
}

function isVisibleDisk(disk: DiskSummary): boolean {
  return !disk.warnings.some((warning) => warning.includes('Disco virtual de prueba'))
}

export default function App() {
  const bridge = window.cloneApp
  const {
    disks,
    jobs,
    activeJobId,
    flow,
    plan,
    inspectedImage,
    setDisks,
    setJobs,
    upsertJob,
    setActiveJobId,
    setFlow,
    updatePlan,
    setInspectedImage
  } = useAppStore()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [lastRefreshAt, setLastRefreshAt] = useState<Date | null>(null)
  const unsubscribeRef = useRef<null | (() => void)>(null)

  const visibleDisks = disks.filter(isVisibleDisk)
  const hiddenVirtualDisks = disks.length - visibleDisks.length
  const sourceDisks = visibleDisks
  const targetDisks = visibleDisks

  const refresh = async () => {
    if (!bridge) {
      throw new Error('El servicio interno no está disponible. Reinicia JaviClone.')
    }
    setError(null)
    const [nextDisks, nextJobs] = await Promise.all([
      bridge.disks.list().then((result) => unwrapApiResult<DiskSummary[]>(result)),
      bridge.jobs.list().then((result) => unwrapApiResult<JobRecord[]>(result))
    ])
    setDisks(nextDisks)
    setJobs(nextJobs)
    setLastRefreshAt(new Date())
  }

  useEffect(() => {
    let disposed = false

    const safeRefresh = async () => {
      if (disposed) return
      try {
        await refresh()
      } catch (caughtError) {
        if (disposed) return
        setError(caughtError instanceof Error ? caughtError.message : 'No se pudo cargar la información.')
      }
    }

    const handleFocus = () => {
      void safeRefresh()
    }

    const intervalId = window.setInterval(() => {
      void safeRefresh()
    }, 5000)

    window.addEventListener('focus', handleFocus)
    void refresh().catch((caughtError) => {
      setError(caughtError instanceof Error ? caughtError.message : 'No se pudo cargar la información.')
    })

    return () => {
      disposed = true
      window.clearInterval(intervalId)
      window.removeEventListener('focus', handleFocus)
      unsubscribeRef.current?.()
    }
  }, [])

  const subscribeToJob = (job: JobRecord) => {
    if (!bridge) {
      setError('El servicio interno no está disponible.')
      return
    }
    unsubscribeRef.current?.()
    unsubscribeRef.current = bridge.jobs.subscribe(job.id, (nextJob) => {
      upsertJob(nextJob)
    })
    setActiveJobId(job.id)
    upsertJob(job)
  }

  const runPlan = async () => {
    setBusy(true)
    setError(null)

    try {
      let job: JobRecord
      if (!bridge) {
        throw new Error('El servicio interno no está disponible.')
      }
      if (flow === 'disk-to-image') {
        job = unwrapApiResult(await bridge.images.create(plan))
      } else if (flow === 'image-to-disk') {
        job = unwrapApiResult(await bridge.images.restore(plan.imagePath || '', plan.targetDiskId || '', plan))
      } else {
        job = unwrapApiResult(await bridge.clones.runDirect(plan))
      }
      subscribeToJob(job)
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'No se pudo iniciar el proceso.')
    } finally {
      setBusy(false)
    }
  }

  const inspectImage = async () => {
    if (!plan.imagePath) return
    setBusy(true)
    setError(null)
    try {
      if (!bridge) {
        throw new Error('El servicio interno no está disponible.')
      }
      const result = unwrapApiResult<HelperInspectResult>(await bridge.images.inspect(plan.imagePath))
      setInspectedImage(result)
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'No se pudo inspeccionar la imagen.')
    } finally {
      setBusy(false)
    }
  }

  const pickDirectory = async (kind: 'imageOutputPath' | 'imagePath') => {
    if (!bridge) {
      setError('El servicio interno no está disponible.')
      return
    }
    const response = kind === 'imageOutputPath'
      ? await bridge.dialog.pickDirectory()
      : await bridge.dialog.pickImageDirectory()
    const path = unwrapApiResult(response)
    if (path) {
      updatePlan({ [kind]: path } as Partial<ClonePlan>)
      if (kind === 'imagePath') {
        setInspectedImage(null)
      }
    }
  }

  const selectedSource = visibleDisks.find((disk) => disk.id === plan.sourceDiskId)
  const selectedTarget = visibleDisks.find((disk) => disk.id === plan.targetDiskId)

  return (
    <div className="app-shell">
      {!bridge ? (
        <div className="alert danger">
          JaviClone debe abrirse desde la aplicación de escritorio para acceder a los discos. Reinicia la aplicación si
          el problema continúa.
        </div>
      ) : null}
      <header className="hero">
        <div className="hero-brand">
          <JaviCloneLogo />
          <div className="hero-copy-block">
            <p className="eyebrow">JaviClone</p>
            <h1>Clonación y restauración de discos</h1>
            <p className="hero-copy">
              Prepara copias directas o imágenes verificables con selección clara de origen, destino y políticas de
              seguridad.
            </p>
          </div>
        </div>
        <div className="hero-actions">
          <button className="secondary-button" onClick={() => void refresh()} type="button">
            Actualizar discos
          </button>
          <button className="secondary-button" onClick={() => void bridge?.app.elevateIfNeeded()} type="button">
            Ver permisos
          </button>
        </div>
      </header>

      <main className="workspace-grid">
        <section className="panel composer">
          <div className="panel-header">
            <h2>Nuevo proceso</h2>
            <span>Plan de clonación</span>
          </div>
          <FlowTabs
            flow={flow}
            onSelect={(nextFlow) => {
              setFlow(nextFlow)
              setError(null)
            }}
          />

          <div className="form-grid">
            {flow !== 'image-to-disk' ? (
              <DiskList
                title="Origen"
                disks={sourceDisks}
                selectedDiskId={plan.sourceDiskId}
                onSelect={(sourceDiskId) => updatePlan({ sourceDiskId })}
              />
            ) : null}

            {flow !== 'disk-to-image' ? (
              <DiskList
                title="Destino"
                disks={targetDisks}
                selectedDiskId={plan.targetDiskId}
                onSelect={(targetDiskId) => updatePlan({ targetDiskId })}
              />
            ) : null}

            {flow === 'disk-to-image' ? (
              <section className="panel nested">
                <div className="panel-header">
                  <h3>Salida de imagen</h3>
                  <span>Archivo .javiclone</span>
                </div>
                <label className="field">
                  <span>Carpeta de destino</span>
                  <div className="path-row">
                    <input
                      value={plan.imageOutputPath || ''}
                      onChange={(event) => updatePlan({ imageOutputPath: event.target.value })}
                      placeholder="/ruta/destino/JaviCloneBackup.javiclone"
                    />
                    <button className="secondary-button" type="button" onClick={() => void pickDirectory('imageOutputPath')}>
                      Seleccionar
                    </button>
                  </div>
                </label>
              </section>
            ) : null}

            {flow === 'image-to-disk' ? (
              <section className="panel nested">
                <div className="panel-header">
                  <h3>Imagen fuente</h3>
                  <span>Validación</span>
                </div>
                <label className="field">
                  <span>Ruta de imagen</span>
                  <div className="path-row">
                    <input
                      value={plan.imagePath || ''}
                      onChange={(event) => updatePlan({ imagePath: event.target.value })}
                      placeholder="/ruta/a/mi-backup.javiclone"
                    />
                    <button className="secondary-button" type="button" onClick={() => void pickDirectory('imagePath')}>
                      Seleccionar
                    </button>
                  </div>
                </label>
                <button className="secondary-button" type="button" onClick={() => void inspectImage()}>
                  Validar imagen
                </button>
                {inspectedImage ? (
                  <div className="inspection-card">
                    <strong>{inspectedImage.manifest.source.model}</strong>
                    <span>{inspectedImage.manifest.source.scheme.toUpperCase()}</span>
                    <span>{partitionSummaryLabel(inspectedImage.manifest.partitions.length)}</span>
                  </div>
                ) : null}
              </section>
            ) : null}
          </div>

          <section className="panel nested">
            <div className="panel-header">
              <h3>Opciones de copia</h3>
              <span>Seguridad y tamaño</span>
            </div>
            <div className="option-grid">
              <label className="toggle-row">
                <input
                  checked={plan.expandTarget}
                  onChange={(event) => updatePlan({ expandTarget: event.target.checked })}
                  type="checkbox"
                />
                <span>Expandir el destino si hay espacio disponible</span>
              </label>

              <label className="field">
                <span>Compresión</span>
                <select
                  value={plan.compressionLevel}
                  onChange={(event) => updatePlan({ compressionLevel: event.target.value as ClonePlan['compressionLevel'] })}
                >
                  <option value="none">Sin compresión</option>
                  <option value="normal">Normal</option>
                  <option value="high">Alta</option>
                </select>
              </label>

              <label className="toggle-row">
                <input
                  checked={plan.encryption.enabled}
                  onChange={(event) => updatePlan({ encryption: { enabled: event.target.checked } })}
                  type="checkbox"
                />
                <span>Cifrar imagen con contraseña</span>
              </label>

              {plan.encryption.enabled ? (
                <label className="field">
                  <span>Contraseña</span>
                  <input
                    type="password"
                    value={plan.encryption.password || ''}
                    onChange={(event) =>
                      updatePlan({
                        encryption: {
                          ...plan.encryption,
                          password: event.target.value
                        }
                      })
                    }
                    placeholder="Contraseña de cifrado"
                  />
                </label>
              ) : null}
            </div>
          </section>

          <section className="summary-strip">
            <div>
              <span className="label">Origen</span>
              <strong>{selectedSource?.model || selectedSource?.devicePath || 'No seleccionado'}</strong>
            </div>
            <div>
              <span className="label">Destino</span>
              <strong>{selectedTarget?.model || selectedTarget?.devicePath || plan.imageOutputPath || plan.imagePath || 'No seleccionado'}</strong>
            </div>
            <button className="primary-button" disabled={busy} onClick={() => void runPlan()} type="button">
              {busy ? 'Preparando...' : 'Iniciar proceso'}
            </button>
          </section>

          {error ? <div className="alert danger">{error}</div> : null}
        </section>

        <aside className="sidebar">
          <section className="panel inventory">
            <div className="panel-header">
              <h2>Inventario</h2>
              <span>{visibleDisks.length} detectados</span>
            </div>
            <p className="inventory-note">
              Discos físicos compatibles disponibles para copiar, restaurar o usar como destino.
            </p>
            <p className="inventory-note subtle">
              Última lectura: {lastRefreshAt ? lastRefreshAt.toLocaleTimeString() : 'sincronizando...'}
            </p>
            {hiddenVirtualDisks > 0 ? (
              <p className="inventory-note subtle">
                {hiddenVirtualDisks} disco{hiddenVirtualDisks === 1 ? '' : 's'} virtual{hiddenVirtualDisks === 1 ? '' : 'es'} de prueba
                oculto{hiddenVirtualDisks === 1 ? '' : 's'}.
              </p>
            ) : null}
            <div className="inventory-list">
              {visibleDisks.length === 0 ? (
                <div className="empty-state">No hay discos físicos compatibles detectados.</div>
              ) : null}
              {visibleDisks.map((disk) => (
                <article key={disk.id} className="inventory-item">
                  <div className="inventory-head">
                    <strong>{disk.model || disk.devicePath}</strong>
                    <span>{disk.sizeBytes.toLocaleString()} bytes</span>
                  </div>
                  <p>
                    {disk.devicePath} · {disk.scheme.toUpperCase()} · {disk.kind}
                  </p>
                  <p>
                    {disk.partitions.length} entradas · {disk.serial || 'sin serial'}
                  </p>
                </article>
              ))}
            </div>
          </section>

          <JobConsole jobs={jobs} activeJobId={activeJobId} onSelect={setActiveJobId} />
        </aside>
      </main>
    </div>
  )
}
