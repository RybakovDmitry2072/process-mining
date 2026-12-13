import { useReactFlow, useViewport, type Viewport } from "@xyflow/react"
import { FiMinus, FiPlus } from "react-icons/fi"

export function CanvasControls({
  canFit,
  selectedIds,
  onCommitViewport,
}: {
  canFit: boolean
  selectedIds?: string[]
  onCommitViewport?: (viewport: Viewport) => void
}) {
  const { fitView, getViewport, zoomIn, zoomOut } = useReactFlow()
  const { zoom } = useViewport()

  async function apply(action: Promise<boolean>) {
    if (await action) onCommitViewport?.(getViewport())
  }

  return (
    <fieldset
      className="pm-map-controls nodrag nopan nowheel"
      aria-label="Масштаб холста"
    >
      <button
        type="button"
        className="pm-icon"
        aria-label="Уменьшить масштаб"
        onClick={() => void apply(zoomOut())}
      >
        <FiMinus />
      </button>
      {selectedIds && (
        <button type="button" className="pm-btn" onClick={() => void apply(fitView({
          nodes: selectedIds.map((id) => ({ id })),
          padding: 0.3,
          maxZoom: 1.3,
        }))}>
          К переходу
        </button>
      )}
      <span className="pm-badge">{Math.round(zoom * 100)}%</span>
      <button
        type="button"
        className="pm-btn"
        disabled={!canFit}
        onClick={() =>
          void apply(
            fitView({
              padding: 0.22,
              maxZoom: 1,
              duration: matchMedia("(prefers-reduced-motion: reduce)").matches
                ? 0
                : 220,
            }),
          )
        }
      >
        Вписать всё
      </button>
      <button
        type="button"
        className="pm-icon"
        aria-label="Увеличить масштаб"
        onClick={() => void apply(zoomIn())}
      >
        <FiPlus />
      </button>
    </fieldset>
  )
}
