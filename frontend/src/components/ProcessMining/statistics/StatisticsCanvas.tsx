import {
  type Node,
  type NodeProps,
  NodeResizer,
  type OnNodesChange,
  ReactFlow,
  useNodesState,
  type Viewport,
} from "@xyflow/react"
import { createContext, useContext, useEffect, useState } from "react"
import { FiList, FiSettings } from "react-icons/fi"
import type { ExploreField, Layout } from "@/client"
import { useColorMode } from "@/components/ui/color-mode"
import { CanvasControls } from "../CanvasControls"
import { CanvasGrid } from "../CanvasGrid"
import { widgetSubtitle, widgetTitle } from "./catalog"
import { StatisticsChart } from "./StatisticsChart"
import type { Widget, WidgetResult } from "./state"

const MIN_WIDTH = 240
const MIN_HEIGHT = 170
type CardNode = Node<{ widget: Widget }, "statistic">
export type LayoutChange = { id: string; layout: Partial<Layout> }

type CanvasOptions = {
  results?: Record<string, WidgetResult>
  fields?: ExploreField[]
  timezone?: string
  staleIds: ReadonlySet<string>
  calculationFailed: boolean
  disabled: boolean
  edit: (id: string) => void
  details: (id: string, key?: string) => void
  updateLayouts: (changes: LayoutChange[]) => void
}

const CanvasContext = createContext<CanvasOptions | null>(null)

function StatisticNode({ data: { widget }, selected }: NodeProps<CardNode>) {
  const options = useContext(CanvasContext)
  if (!options) return null
  const result = options.results?.[widget.id]
  const stale = options.staleIds.has(widget.id)
  const title = widgetTitle(widget)
  const subtitle = widgetSubtitle(widget, options.timezone)
  return (
    <article className="pm-stat-card" aria-label={title}>
      <NodeResizer
        minWidth={MIN_WIDTH}
        minHeight={MIN_HEIGHT}
        isVisible={selected && !options.disabled}
        handleClassName="pm-stat-resize-handle"
        onResizeEnd={(_, layout) =>
          options.updateLayouts([{ id: widget.id, layout }])
        }
      />
      <header className="pm-stat-card-header">
        <div className="pm-stat-drag">
          <h3 title={title}>{title}</h3>
          {subtitle && <span title={subtitle}>{subtitle}</span>}
        </div>

        {result?.type === "explore" && (
          <button
            type="button"
            className="pm-icon nodrag"
            aria-label={`Данные: ${title}`}
            disabled={stale}
            onClick={() => options.details(widget.id)}
          >
            <FiList />
          </button>
        )}
        <button
          type="button"
          className="pm-icon nodrag"
          aria-label={`Настроить: ${title}`}
          onClick={() => options.edit(widget.id)}
          disabled={options.disabled}
        >
          <FiSettings />
        </button>
      </header>
      <div className="pm-stat-card-body nodrag">
        {result ? (
          <StatisticsChart
            widget={widget}
            result={result}
            fields={options.fields}
            drill={stale ? undefined : (key) => options.details(widget.id, key)}
          />
        ) : options.calculationFailed ? (
          <p className="pm-stat-no-data">Данные недоступны.</p>
        ) : (
          <output className="pm-stat-no-data">Считаем данные…</output>
        )}
      </div>
    </article>
  )
}

const nodeTypes = { statistic: StatisticNode }

function toNode(widget: Widget, selected = false): CardNode {
  const { x, y, width, height } = widget.layout
  return {
    id: widget.id,
    type: "statistic",
    data: { widget },
    position: { x, y },
    width,
    height,
    selected,
    dragHandle: ".pm-stat-drag",
    ariaLabel: widgetTitle(widget),
  }
}

export function StatisticsCanvas({
  widgets,
  viewport,
  updateViewport,
  ...options
}: CanvasOptions & {
  widgets: Widget[]
  viewport: Viewport
  updateViewport: (viewport: Viewport) => void
}) {
  const { colorMode } = useColorMode()
  const [nodes, setNodes, applyChanges] = useNodesState<CardNode>(
    widgets.map((widget) => toNode(widget)),
  )
  const [camera, setCamera] = useState(viewport)
  useEffect(() => {
    setNodes((previous) => {
      const byId = new Map(previous.map((node) => [node.id, node]))
      return widgets.map((widget) =>
        toNode(widget, byId.get(widget.id)?.selected),
      )
    })
  }, [setNodes, widgets])
  useEffect(() => setCamera(viewport), [viewport])

  const onNodesChange: OnNodesChange<CardNode> = (changes) => {
    applyChanges(changes)
    const moves = changes.flatMap((change) =>
      change.type === "position" && change.dragging === false && change.position
        ? [{ id: change.id, layout: change.position }]
        : [],
    )
    if (moves.length) options.updateLayouts(moves)
  }
  return (
    <CanvasContext.Provider value={options}>
      <ReactFlow<CardNode>
        colorMode={colorMode}
        nodes={nodes}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        viewport={camera}
        onViewportChange={setCamera}
        onMoveEnd={(_, next) => updateViewport(next)}
        nodesDraggable={!options.disabled}
        nodesConnectable={false}
        deleteKeyCode={null}
        minZoom={0.05}
        maxZoom={2.5}
        zoomOnScroll={false}
        preventScrolling={false}
        zoomOnDoubleClick={false}
      >
        <CanvasGrid />
        <CanvasControls
          canFit={widgets.length > 0 && !options.disabled}
          onCommitViewport={updateViewport}
        />
      </ReactFlow>
    </CanvasContext.Provider>
  )
}
