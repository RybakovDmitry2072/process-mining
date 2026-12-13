import {
  Background,
  BaseEdge,
  type Edge,
  type EdgeProps,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import type { ElkEdgeSection, ElkNode } from "elkjs/lib/elk-api.js"
import { type CSSProperties, useMemo, useState } from "react"
import { FiMinus, FiPlus } from "react-icons/fi"
import { nodeHeight, nodeWidth } from "./graphLayout"
import {
  type Analysis,
  duration,
  edgeId,
  type GraphEdge,
  number,
} from "./model"

export interface AppliedVariant {
  id: string
  number: number
}

const routeColors = ["#4c55a9", "#16796e", "#a26527", "#9d4777", "#526d32"]
const sharedColor = "#6b4c91"
const normalColor = "#7988aa"

function membership(
  ids: string[] | undefined,
  variants: AppliedVariant[],
  focused?: string,
) {
  const members = variants.filter(({ id }) => ids?.includes(id))
  const focusIndex = focused
    ? variants.findIndex(({ id }) => id === focused)
    : -1
  const highlighted =
    focusIndex >= 0 && !!ids?.includes(variants[focusIndex].id)
  const visible = members
    .slice(0, 3)
    .map(({ number }) => `№${number}`)
    .join(" · ")
  return {
    text: members.length > 3 ? `${visible} · +${members.length - 3}` : visible,
    color: highlighted
      ? routeColors[variants.length > 5 ? 0 : focusIndex]
      : variants.length > 5
        ? normalColor
        : members.length > 1
          ? variants.length === 2
            ? sharedColor
            : normalColor
          : (routeColors[variants.indexOf(members[0])] ?? normalColor),
    dimmed: focusIndex >= 0 && !highlighted,
  }
}

function edgeGeometry(section: ElkEdgeSection) {
  const points = [
    section.startPoint,
    ...(section.bendPoints ?? []),
    section.endPoint,
  ]
  const segments = points.slice(1).map((point, index) => ({
    from: points[index],
    to: point,
    length: Math.hypot(point.x - points[index].x, point.y - points[index].y),
  }))
  const longest = segments.reduce((best, segment) =>
    segment.length > best.length ? segment : best,
  )
  return {
    path: points
      .map((point, index) => {
        if (index === 0) return `M ${point.x},${point.y}`
        if (index === points.length - 1) return `L ${point.x},${point.y}`
        const before = segments[index - 1]
        const after = segments[index]
        const radius = Math.min(9, before.length / 2, after.length / 2)
        if (!radius) return `L ${point.x},${point.y}`
        const start = {
          x: point.x + ((before.from.x - point.x) * radius) / before.length,
          y: point.y + ((before.from.y - point.y) * radius) / before.length,
        }
        const end = {
          x: point.x + ((after.to.x - point.x) * radius) / after.length,
          y: point.y + ((after.to.y - point.y) * radius) / after.length,
        }
        return `L ${start.x},${start.y} Q ${point.x},${point.y} ${end.x},${end.y}`
      })
      .join(" "),
    x: (longest.from.x + longest.to.x) / 2,
    y: (longest.from.y + longest.to.y) / 2,
  }
}

type MapNode = Node<
  {
    label: string
    count: number
    active: boolean
    membership: ReturnType<typeof membership>
  },
  "process"
>
type MapEdge = Edge<
  {
    geometry: ReturnType<typeof edgeGeometry>
    item: GraphEdge
    pulse?: number
  },
  "transition"
>

function ActivityNode({ data }: NodeProps<MapNode>) {
  return (
    <div
      className="pm-activity"
      title={data.label}
      data-active={data.active}
      data-dimmed={data.membership.dimmed}
      style={
        data.membership.text
          ? ({ "--pm-node-accent": data.membership.color } as CSSProperties)
          : undefined
      }
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <strong>{data.label}</strong>
      <span className="pm-badge pm-soft">{number(data.count)}</span>
      {data.membership.text && (
        <small style={{ color: data.membership.color }}>
          {data.membership.text}
        </small>
      )}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  )
}

function TransitionEdge({
  id,
  data,
  label,
  style,
  markerEnd,
  labelStyle,
  labelBgStyle,
}: EdgeProps<MapEdge>) {
  if (!data) return null
  return (
    <g className="pm-process-edge">
      <BaseEdge
        id={id}
        path={data.geometry.path}
        labelX={data.geometry.x}
        labelY={data.geometry.y}
        label={label}
        markerEnd={markerEnd}
        style={style}
        labelStyle={labelStyle}
        labelBgStyle={labelBgStyle}
        labelBgPadding={[7, 5]}
        labelBgBorderRadius={5}
        interactionWidth={18}
      />
      {data.pulse !== undefined && (
        <path
          key={data.pulse}
          className="pm-edge-pulse"
          d={data.geometry.path}
          pathLength={100}
        />
      )}
    </g>
  )
}

const nodeTypes = { process: ActivityNode }
const edgeTypes = { transition: TransitionEdge }

function MapControls() {
  const { fitView, zoomIn, zoomOut } = useReactFlow()
  const { zoom } = useViewport()
  return (
    <fieldset className="pm-map-controls" aria-label="Масштаб карты">
      <button
        type="button"
        className="pm-icon"
        aria-label="Уменьшить масштаб"
        onClick={() => zoomOut()}
      >
        <FiMinus />
      </button>
      <span className="pm-badge">{Math.round(zoom * 100)}%</span>
      <button
        type="button"
        className="pm-btn"
        onClick={() =>
          fitView({
            padding: 0.22,
            maxZoom: 1,
            duration: matchMedia("(prefers-reduced-motion: reduce)").matches
              ? 0
              : 220,
          })
        }
      >
        Вписать граф
      </button>
      <button
        type="button"
        className="pm-icon"
        aria-label="Увеличить масштаб"
        onClick={() => zoomIn()}
      >
        <FiPlus />
      </button>
    </fieldset>
  )
}

function ComparisonLegend({
  comparison,
  pinned,
  setPinned,
  setPreview,
}: {
  comparison: AppliedVariant[]
  pinned: string | undefined
  setPinned: (id: string | undefined) => void
  setPreview: (id: string | undefined) => void
}) {
  if (!comparison.length) return null
  return (
    <fieldset
      className="pm-map-legend nodrag nopan nowheel"
      aria-label="Принадлежность к сценариям"
    >
      {comparison.map((variant, index) => (
        <button
          type="button"
          className="pm-legend-item"
          key={variant.id}
          aria-pressed={pinned === variant.id}
          style={{
            color: comparison.length <= 5 ? routeColors[index] : undefined,
          }}
          onPointerEnter={() => setPreview(variant.id)}
          onPointerLeave={() => setPreview(undefined)}
          onFocus={() => setPreview(variant.id)}
          onBlur={() => setPreview(undefined)}
          onClick={() =>
            setPinned(pinned === variant.id ? undefined : variant.id)
          }
        >
          Сценарий №{variant.number}
        </button>
      ))}
      {comparison.length > 1 && (
        <span
          style={{ color: comparison.length === 2 ? sharedColor : undefined }}
        >
          Общие переходы
        </span>
      )}
    </fieldset>
  )
}

interface Props {
  graph: Analysis["graph"]
  layout: ElkNode
  pulse: number
  comparison: AppliedVariant[]
  mode: "frequency" | "time"
  activeEdge: string | undefined
  showEdge: (edge: GraphEdge) => void
}

export function ProcessMap({
  graph,
  layout,
  pulse,
  comparison,
  mode,
  activeEdge,
  showEdge,
}: Props) {
  const [pinned, setPinned] = useState<string>()
  const [preview, setPreview] = useState<string>()
  const focused = preview ?? pinned
  const selectedEdge = graph.edges.find((item) => edgeId(item) === activeEdge)

  const nodes = useMemo<MapNode[]>(() => {
    const positions = new Map(
      layout.children?.map((node) => [
        node.id,
        { x: node.x ?? 0, y: node.y ?? 0 },
      ]),
    )
    return graph.nodes.flatMap((node) => {
      const position = positions.get(node.id)
      return position
        ? [
            {
              id: node.id,
              position,
              type: "process",
              width: nodeWidth,
              height: nodeHeight,
              data: {
                label: node.label,
                count: node.event_count,
                membership: membership(node.variant_ids, comparison, focused),
                active:
                  node.id === selectedEdge?.source ||
                  node.id === selectedEdge?.target,
              },
            },
          ]
        : []
    })
  }, [layout, graph.nodes, comparison, focused, selectedEdge])

  const edges = useMemo<MapEdge[]>(() => {
    const labels = new Map(graph.nodes.map((node) => [node.id, node.label]))
    const sections = new Map(
      layout.edges?.map((edge) => [edge.id, edge.sections?.[0]]),
    )
    return graph.edges.flatMap((edge) => {
      const id = edgeId(edge)
      const section = sections.get(id)
      if (!section) return []
      const member = membership(edge.variant_ids, comparison, focused)
      const selected = id === activeEdge
      const color = selected && !member.text ? "#404bb1" : member.color
      const width = Math.min(
        2.6,
        1.5 + Math.log10(Math.max(edge.occurrence_count, 1)) * 0.55,
      )
      const metric =
        mode === "frequency"
          ? number(edge.occurrence_count)
          : duration(edge.median_interval_seconds)
      return [
        {
          id,
          type: "transition",
          source: edge.source,
          target: edge.target,
          ariaLabel: `Переход ${labels.get(edge.source)} → ${labels.get(edge.target)}`,
          data: {
            geometry: edgeGeometry(section),
            item: edge,
            pulse: selected ? pulse : undefined,
          },
          ariaRole: "button",
          domAttributes: {
            "aria-pressed": selected,
            onKeyDown: (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault()
                showEdge(edge)
              }
            },
          },
          label: member.text ? `${metric}  |  ${member.text}` : metric,
          style: {
            stroke: color,
            "--pm-edge-width": selected ? 3 : width,
            opacity: member.dimmed && !selected ? 0.3 : 1,
          } as CSSProperties,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color,
            width: 15,
            height: 15,
          },
          labelStyle: {
            fill: color,
            opacity: member.dimmed && !selected ? 0.42 : 1,
            fontWeight: 600,
            fontSize: 12,
            pointerEvents: "none",
          },
          labelBgStyle: { fill: "#fff", stroke: selected ? color : "#dce1ec" },
          zIndex: selected ? 3 : member.dimmed ? 0 : 1,
        },
      ]
    })
  }, [
    layout,
    graph.edges,
    graph.nodes,
    comparison,
    mode,
    activeEdge,
    focused,
    pulse,
    showEdge,
  ])

  return (
    <ReactFlowProvider>
      <ReactFlow<MapNode, MapEdge>
        nodes={nodes}
        edges={edges}
        elementsSelectable={false}
        deleteKeyCode={null}
        zoomOnScroll={false}
        preventScrolling={false}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={{ padding: 0.22, maxZoom: 1 }}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        minZoom={0.05}
        maxZoom={2.5}
        zoomOnDoubleClick={false}
        onEdgeClick={(_, edge) => {
          if (edge.data) showEdge(edge.data.item)
        }}
      >
        <Background color="#dce2ee" gap={22} size={1} />
        <ComparisonLegend
          comparison={comparison}
          pinned={pinned}
          setPinned={setPinned}
          setPreview={setPreview}
        />
        <MapControls />
      </ReactFlow>
    </ReactFlowProvider>
  )
}
