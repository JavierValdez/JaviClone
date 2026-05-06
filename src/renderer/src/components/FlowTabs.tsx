import type { FlowKind } from '@shared/contracts'

const labels: Record<FlowKind, { title: string; subtitle: string }> = {
  'disk-to-image': {
    title: 'Crear imagen',
    subtitle: 'Guardar un disco como respaldo .javiclone'
  },
  'image-to-disk': {
    title: 'Restaurar imagen',
    subtitle: 'Escribir una imagen existente en un disco'
  },
  'disk-to-disk': {
    title: 'Clon directo',
    subtitle: 'Copiar de un disco a otro sin archivo intermedio'
  }
}

export function FlowTabs({
  flow,
  onSelect
}: {
  flow: FlowKind
  onSelect: (flow: FlowKind) => void
}) {
  return (
    <div className="flow-tabs">
      {(Object.keys(labels) as FlowKind[]).map((key) => (
        <button
          key={key}
          className={`flow-tab ${flow === key ? 'is-active' : ''}`}
          onClick={() => onSelect(key)}
          type="button"
        >
          <span>{labels[key].title}</span>
          <small>{labels[key].subtitle}</small>
        </button>
      ))}
    </div>
  )
}
