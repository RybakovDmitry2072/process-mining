import {
  Background,
  BaseEdge,
  type Edge,
  type EdgeProps,
  Handle,
  MarkerType,
  MiniMap,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import type { ElkEdgeSection, ElkNode } from "elkjs/lib/elk-api.js"
import { type CSSProperties, useMemo, useState } from "react"
import type { TransitionSlaResult } from "@/client"
import { CanvasControls } from "./CanvasControls"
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
  label?: string
}

const routeColors = ["#4c55a9", "#16796e", "#a26527", "#9d4777", "#526d32"]
const sharedColor = "#6b4c91"
const normalColor = "#7988aa"
const sharedFocus = Symbol("shared transitions")
type LegendFocus = string | typeof sharedFocus

function matchesFocus(ids: string[] | undefined, focus: LegendFocus) {
  return focus === sharedFocus ? (ids?.length ?? 0) > 1 : !!ids?.includes(focus)
}

function membership(
  ids: string[] | undefined,
  variants: AppliedVariant[],
  focused?: LegendFocus,
) {
  const members = variants.filter(({ id }) => ids?.includes(id))
  const focusIndex = focused
    ? variants.findIndex(({ id }) => id === focused)
    : -1
  const highlighted =
    focused !== undefined &&
    matchesFocus(
      members.map(({ id }) => id),
      focused,
    )
  const pairComparison = variants.some(({ label }) => label !== undefined)
  const visible = members
    .slice(0, 3)
    .map(({ number, label }) => label ?? `№${number}`)
    .join(" · ")
  return {
    text:
      pairComparison && members.length > 1
        ? ""
        : members.length > 3
          ? `${visible} · +${members.length - 3}`
          : visible,
    color:
      highlighted && focusIndex >= 0
        ? routeColors[variants.length > 5 ? 0 : focusIndex]
        : variants.length > 5
          ? normalColor
          : members.length > 1
            ? variants.length === 2
              ? pairComparison
                ? normalColor
                : sharedColor
              : normalColor
            : (routeColors[variants.indexOf(members[0])] ?? normalColor),
    dimmed: focused !== undefined && !highlighted,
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

function ComparisonLegend({
  comparison,
  pinned,
  canShowShared,
  setPinned,
  setPreview,
}: {
  comparison: AppliedVariant[]
  pinned: LegendFocus | undefined
  canShowShared: boolean
  setPinned: (focus: LegendFocus | undefined) => void
  setPreview: (focus: LegendFocus | undefined) => void
}) {
  if (!comparison.length) return null

  function toggle(focus: LegendFocus) {
    setPreview(undefined)
    setPinned(pinned === focus ? undefined : focus)
  }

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
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setPreview(variant.id)
          }}
          onPointerLeave={() => setPreview(undefined)}
          onClick={() => toggle(variant.id)}
        >
          {variant.label
            ? `Маршрут ${variant.label} · №${variant.number}`
            : `Сценарий №${variant.number}`}
        </button>
      ))}
      {comparison.length > 1 && (
        <button
          type="button"
          className="pm-legend-item pm-legend-shared"
          aria-pressed={pinned === sharedFocus}
          disabled={!canShowShared}
          title={
            canShowShared
              ? "Переходы, которые есть в двух и более выбранных сценариях"
              : "У выбранных сценариев нет общих переходов"
          }
          onClick={() => toggle(sharedFocus)}
        >
          Общие переходы
        </button>
      )}
    </fieldset>
  )
}

function defaultDetail(count: number, limit: number) {
  return count > limit ? Math.max(1, Math.floor((limit / count) * 100)) : 100
}

interface Props {
  graph: Analysis["graph"]
  layout: ElkNode
  pulse: number
  comparison: AppliedVariant[]
  focusedRoute?: string[]
  mainRoute?: string[]
  cameraTarget?: string[]
  slaResults?: TransitionSlaResult[]
  mode: "frequency" | "time"
  activeEdge: string | undefined
  showEdge: (edge: GraphEdge) => void
}

export function ProcessMap({
  graph,
  layout,
  pulse,
  comparison,
  focusedRoute,
  mainRoute,
  cameraTarget,
  slaResults,
  mode,
  activeEdge,
  showEdge,
}: Props) {
  const [pinned, setPinned] = useState<LegendFocus>()
  const [preview, setPreview] = useState<LegendFocus>()
  const canShowShared =
    comparison.length > 1 &&
    graph.edges.some(({ variant_ids }) =>
      matchesFocus(variant_ids, sharedFocus),
    )
  const validPinned =
    pinned === sharedFocus
      ? canShowShared
        ? pinned
        : undefined
      : comparison.some(({ id }) => id === pinned)
        ? pinned
        : undefined
  const focused =
    validPinned ??
    (comparison.some(({ id }) => id === preview) ? preview : undefined)
  const focusedEdges = useMemo(
    () =>
      new Set(
        focused === undefined
          ? []
          : graph.edges.filter(({ variant_ids }) =>
              matchesFocus(variant_ids, focused),
            ),
      ),
    [focused, graph.edges],
  )
  const sharedNodes = useMemo(
    () =>
      new Set(
        focused === sharedFocus
          ? Array.from(focusedEdges).flatMap(({ source, target }) => [
              source,
              target,
            ])
          : [],
      ),
    [focused, focusedEdges],
  )
  const selectedEdge = graph.edges.find((item) => edgeId(item) === activeEdge)

  const route = useMemo(() => {
    if (!mainRoute) return undefined
    const ids = new Map(graph.nodes.map(({ id, label }) => [label, id]))
    const steps = mainRoute.map((label) => ids.get(label))
    return {
      nodes: new Set(steps),
      edges: new Set(steps.slice(1).map((id, i) => `${steps[i]}:${id}`)),
    }
  }, [mainRoute, graph.nodes])

  const [requestedActivities, setActivityDetail] = useState<number>()
  const [requestedTransitions, setTransitionDetail] = useState<number>()
  const activityDetail =
    requestedActivities ?? defaultDetail(graph.nodes.length, 24)
  const transitionDetail =
    requestedTransitions ?? defaultDetail(graph.edges.length, 45)

  const visibleGraph = useMemo(() => {
    const nodeIds = new Set(
      graph.nodes
        .slice(0, Math.ceil((graph.nodes.length * activityDetail) / 100))
        .map(({ id }) => id),
    )
    for (const id of route?.nodes ?? []) {
      if (id !== undefined) nodeIds.add(id)
    }
    for (const { source, target } of focusedEdges) {
      nodeIds.add(source)
      nodeIds.add(target)
    }
    const selected = new Set([selectedEdge?.source, selectedEdge?.target])
    for (const id of selected) {
      if (id !== undefined) nodeIds.add(id)
    }
    const candidates = graph.edges.filter(
      ({ source, target }) => nodeIds.has(source) && nodeIds.has(target),
    )
    const maxEdges = Math.ceil((candidates.length * transitionDetail) / 100)
    return {
      nodes: graph.nodes.filter(({ id }) => nodeIds.has(id)),
      edges: candidates.filter(
        (edge, index) =>
          index < maxEdges ||
          edge === selectedEdge ||
          focusedEdges.has(edge) ||
          route?.edges.has(edgeId(edge)),
      ),
    }
  }, [
    activityDetail,
    focusedEdges,
    graph,
    route,
    selectedEdge,
    transitionDetail,
  ])

  const nodes = useMemo<MapNode[]>(() => {
    const positions = new Map(
      layout.children?.map((node) => [
        node.id,
        { x: node.x ?? 0, y: node.y ?? 0 },
      ]),
    )
    return visibleGraph.nodes.flatMap((node) => {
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
                membership:
                  focusedRoute && route
                    ? {
                        text: "",
                        color: routeColors[0],
                        dimmed: !route.nodes.has(node.id),
                      }
                    : focused === sharedFocus
                      ? {
                          ...membership(node.variant_ids, comparison),
                          dimmed: !sharedNodes.has(node.id),
                        }
                      : membership(node.variant_ids, comparison, focused),
                active:
                  node.id === selectedEdge?.source ||
                  node.id === selectedEdge?.target,
              },
            },
          ]
        : []
    })
  }, [
    layout,
    visibleGraph.nodes,
    comparison,
    focused,
    selectedEdge,
    route,
    focusedRoute,
    sharedNodes,
  ])

  const edges = useMemo<MapEdge[]>(() => {
    const labels = new Map(graph.nodes.map((node) => [node.id, node.label]))
    const breachCount = new Map(
      slaResults?.map((rule) => [
        JSON.stringify([rule.from_activity, rule.to_activity]),
        rule.breach_count,
      ]),
    )
    const sections = new Map(
      layout.edges?.map((edge) => [edge.id, edge.sections?.[0]]),
    )
    return visibleGraph.edges.flatMap((edge) => {
      const id = edgeId(edge)
      const section = sections.get(id)
      if (!section) return []
      const member =
        focusedRoute && route
          ? {
              text: "",
              color: route.edges.has(id) ? routeColors[0] : normalColor,
              dimmed: !route.edges.has(id),
            }
          : membership(edge.variant_ids, comparison, focused)
      const selected = id === activeEdge
      const breaches =
        breachCount.get(
          JSON.stringify([labels.get(edge.source), labels.get(edge.target)]),
        ) ?? 0
      const color =
        breaches && !comparison.length
          ? "#a4480e"
          : selected && !member.text
            ? "#404bb1"
            : member.color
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
          label: [
            metric,
            member.text,
            breaches ? `SLA: ${number(breaches)}` : "",
          ]
            .filter(Boolean)
            .join("  |  "),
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
    visibleGraph.edges,
    graph.nodes,
    comparison,
    mode,
    activeEdge,
    focused,
    pulse,
    showEdge,
    route,
    slaResults,
    focusedRoute,
  ])

  return (
    <ReactFlowProvider>
      <details className="pm-map-detail-level">
        <summary>
          Детализация · {nodes.length}/{graph.nodes.length} действий ·{" "}
          {edges.length}/{graph.edges.length} переходов
        </summary>
        <label>
          Переходы · {transitionDetail}%
          <input
            type="range"
            min={0}
            max={100}
            value={transitionDetail}
            onChange={(event) =>
              setTransitionDetail(event.currentTarget.valueAsNumber)
            }
          />
        </label>
        <label>
          Действия · {activityDetail}%
          <input
            type="range"
            min={1}
            max={100}
            value={activityDetail}
            onChange={(event) =>
              setActivityDetail(event.currentTarget.valueAsNumber)
            }
          />
        </label>
      </details>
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
          pinned={validPinned}
          canShowShared={canShowShared}
          setPinned={setPinned}
          setPreview={setPreview}
        />
        {(nodes.length > 14 || edges.length > 24) && (
          <MiniMap
            className="pm-map-minimap"
            ariaLabel="Мини-карта процесса"
            pannable
            zoomable
          />
        )}
        <CanvasControls
          canFit={nodes.length > 0}
          cameraTarget={cameraTarget}
          selectedIds={
            selectedEdge
              ? [selectedEdge.source, selectedEdge.target]
              : undefined
          }
        />
      </ReactFlow>
    </ReactFlowProvider>
  )
}
