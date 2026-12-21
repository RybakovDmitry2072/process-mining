import {
  type Node,
  type NodeProps,
  NodeResizer,
  type OnNodesChange,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Viewport,
} from "@xyflow/react"
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import {
  FiGrid,
  FiLayers,
  FiLayout,
  FiList,
  FiRotateCcw,
  FiSettings,
} from "react-icons/fi"
import type { ExploreField, Layout } from "@/client"
import { useColorMode } from "@/components/ui/color-mode"
import { CanvasControls } from "../CanvasControls"
import { CanvasGrid } from "../CanvasGrid"
import { widgetSubtitle, widgetTitle } from "./catalog"
import { isMetric } from "./layout"
import { StatisticsChart } from "./StatisticsChart"
import type { Widget, WidgetResult } from "./state"
import { WidgetIcon, widgetKind } from "./WidgetIcon"

const MIN_WIDTH = 240
const MIN_HEIGHT = 184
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
  return <StatisticCard widget={widget} selected={selected} />
}

function StatisticCard({
  widget,
  selected,
}: {
  widget: Widget
  selected?: boolean
}) {
  const options = useContext(CanvasContext)
  if (!options) return null
  const result = options.results?.[widget.id]
  const stale = options.staleIds.has(widget.id)
  const kind = widgetKind(widget)
  const title = widgetTitle(widget)
  const subtitle = widgetSubtitle(widget, options.timezone)
  return (
    <article
      className="pm-stat-card"
      aria-label={title}
      data-kind={kind}
      data-stale={stale}
      data-metric={isMetric(widget)}
    >
      {selected !== undefined && (
        <NodeResizer
          minWidth={MIN_WIDTH}
          minHeight={isMetric(widget) ? 120 : MIN_HEIGHT}
          isVisible={selected && !options.disabled}
          handleClassName="pm-stat-resize-handle"
          onResizeEnd={(_, layout) =>
            options.updateLayouts([{ id: widget.id, layout }])
          }
        />
      )}
      <header className="pm-stat-card-header">
        <div className="pm-stat-drag">
          <WidgetIcon kind={kind} />
          <div className="pm-stat-label">
            <h3 title={title}>{title}</h3>
            {subtitle && <span title={subtitle}>{subtitle}</span>}
          </div>
        </div>

        {result?.type === "explore" && (
          <button
            type="button"
            className="pm-icon nodrag"
            title="Показать данные"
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
          title="Настроить карточку"
          aria-label={`Настроить: ${title}`}
          onClick={() => options.edit(widget.id)}
          disabled={options.disabled}
        >
          <FiSettings />
        </button>
      </header>
      <div className="pm-stat-card-body nodrag nopan">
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

function BoardZoom({
  canFit,
  footer,
}: {
  canFit: boolean
  footer: RefObject<HTMLDivElement | null>
}) {
  const { fitView } = useReactFlow()
  return (
    <CanvasControls
      canFit={canFit}
      onFit={() =>
        fitView({
          padding: {
            x: 0.045,
            top: 0.045,
            bottom: `${(footer.current?.offsetHeight ?? 0) + 12}px`,
          },
          maxZoom: 1,
          minZoom: 0.01,
          duration: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? 0
            : 215,
        })
      }
    />
  )
}

export function StatisticsCanvas({
  widgets,
  status,
  arrange,
  canUndo,
  viewport,
  updateViewport,
  ...options
}: CanvasOptions & {
  status: ReactNode
  arrange: () => void
  canUndo: boolean
  widgets: Widget[]
  viewport: Viewport
  updateViewport: (viewport: Viewport) => void
}) {
  const { colorMode } = useColorMode()
  const [nodes, setNodes, applyChanges] = useNodesState<CardNode>(
    widgets.map((widget) => toNode(widget)),
  )
  const [compact, setCompact] = useState(
    () => matchMedia("(max-width: 700px)").matches,
  )
  const [editLayout, setEditLayout] = useState(false)
  const listMode = compact && !editLayout && widgets.length > 0
  const list = useRef<HTMLDivElement>(null)
  const footer = useRef<HTMLDivElement>(null)
  const previousCount = useRef(widgets.length)
  useEffect(() => {
    const media = matchMedia("(max-width: 700px)")
    const update = () => {
      setCompact(media.matches)
      setEditLayout(false)
    }
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])
  useEffect(() => {
    if (previousCount.current && widgets.length > previousCount.current)
      list.current?.lastElementChild?.scrollIntoView({ block: "nearest" })
    previousCount.current = widgets.length
  }, [widgets.length])
  const [arranging, setArranging] = useState(0)
  useEffect(() => {
    if (!arranging) return
    const timer = window.setTimeout(() => setArranging(0), 250)
    return () => clearTimeout(timer)
  }, [arranging])
  const [camera, setCamera] = useState(viewport)
  const listPreview = useRef<Viewport | null>(null)
  useLayoutEffect(() => {
    setNodes((previous) => {
      const byId = new Map(previous.map((node) => [node.id, node]))
      return widgets.map((widget) =>
        toNode(widget, byId.get(widget.id)?.selected),
      )
    })
  }, [setNodes, widgets])
  useLayoutEffect(() => {
    if (!compact || !editLayout) setCamera(viewport)
  }, [viewport, compact, editLayout])

  function switchLayout() {
    // Opening the canvas on a phone is a local view change, not a board edit.
    const element = list.current
    if (element && widgets.length) {
      const boxes = widgets.map(({ layout }) => layout)
      const left = Math.min(...boxes.map((r) => r.x))
      const top = Math.min(...boxes.map((r) => r.y))
      const width = Math.max(...boxes.map((r) => r.x + r.width)) - left
      const height = Math.max(...boxes.map((r) => r.y + r.height)) - top
      const zoom = Math.max(
        0.01,
        Math.min(
          1,
          (element.clientWidth - 24) / width,
          (element.clientHeight - 60) / height,
        ),
      )
      listPreview.current = {
        x: (element.clientWidth - width * zoom) / 2 - left * zoom,
        y: (element.clientHeight - height * zoom - 24) / 2 - top * zoom,
        zoom,
      }
      setCamera(listPreview.current)
    } else {
      setCamera(viewport)
    }
    setEditLayout(!editLayout)
  }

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
      <ReactFlowProvider>
        {listMode ? (
          <div className="pm-stat-list" ref={list}>
            {widgets.map((widget) => (
              <StatisticCard key={widget.id} widget={widget} />
            ))}
          </div>
        ) : (
          <ReactFlow<CardNode>
            className={arranging ? "pm-stat-arranging" : undefined}
            onPointerDownCapture={() => setArranging(0)}
            colorMode={colorMode}
            nodes={nodes}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            viewport={camera}
            onViewportChange={setCamera}
            onMoveEnd={(_, next) => {
              // React Flow also reports the initial transform when remounting.
              const local = listPreview.current
              if (
                local &&
                local.x === next.x &&
                local.y === next.y &&
                local.zoom === next.zoom
              )
                return
              listPreview.current = null
              updateViewport(next)
            }}
            nodesDraggable={!options.disabled}
            nodesConnectable={false}
            deleteKeyCode={null}
            minZoom={0.01}
            maxZoom={2.5}
            zoomOnScroll={false}
            preventScrolling={false}
            zoomOnDoubleClick={false}
          >
            <CanvasGrid dots />
          </ReactFlow>
        )}
        <div
          className="pm-canvas-tools pm-stat-footer"
          data-overlay={!listMode}
          ref={footer}
        >
          <div className="pm-canvas-caption pm-stat-summary">
            {widgets.length > 0 && (
              <span className="pm-stat-total">
                Карточек <b>{widgets.length}</b>
              </span>
            )}
            {status}
          </div>
          <div className="pm-stat-navigation">
            {!compact && widgets.length > 1 && (
              <button
                type="button"
                className="pm-btn pm-stat-arrange"
                disabled={options.disabled}
                title={
                  canUndo
                    ? "Вернуть размеры и расположение карточек"
                    : "Расположить показатели и графики по сетке под размер экрана"
                }
                onClick={(event) => {
                  setArranging(event.detail > 0 ? event.timeStamp : 0)
                  arrange()
                }}
              >
                {canUndo ? (
                  <>
                    <FiRotateCcw /> Отменить выравнивание
                  </>
                ) : (
                  <>
                    <FiLayout /> Выровнять
                  </>
                )}
              </button>
            )}
            {compact && widgets.length > 0 && (
              <button
                type="button"
                className="pm-btn pm-stat-toggle"
                onClick={switchLayout}
                title={
                  listMode
                    ? "Редактировать раскладку на холсте"
                    : "Показать карточки списком"
                }
              >
                {listMode ? (
                  <>
                    <FiGrid /> Холст
                  </>
                ) : (
                  <>
                    <FiLayers /> Список
                  </>
                )}
              </button>
            )}
            {!listMode && (
              <BoardZoom
                canFit={widgets.length > 0 && !options.disabled}
                footer={footer}
              />
            )}
          </div>
        </div>
      </ReactFlowProvider>
    </CanvasContext.Provider>
  )
}
