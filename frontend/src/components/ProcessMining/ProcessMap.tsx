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
import { useColorMode } from "@/components/ui/color-mode"
import { CanvasControls } from "./CanvasControls"
import { type LayoutDirection, nodeHeight, nodeWidth } from "./graphLayout"
import { MapDetailSlider } from "./MapDetailSlider"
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

const edgePalettes = {
  light: {
    routes: ["#4c55a9", "#16796e", "#a26527", "#9d4777", "#526d32"],
    shared: "#6b4c91",
    normal: "#7988aa",
    selected: "#404bb1",
    breach: "#a4480e",
  },
  dark: {
    routes: ["#a4afff", "#6bd4c4", "#f0b879", "#eea2cc", "#b4d38b"],
    shared: "#c5a5ef",
    normal: "#a1b0cc",
    selected: "#b3baff",
    breach: "#ffb87c",
  },
}
const sharedFocus = "shared-transitions"

function matchesFocus(ids: string[] | undefined, focus: string) {
  return focus === sharedFocus ? (ids?.length ?? 0) > 1 : !!ids?.includes(focus)
}

function membership(
  ids: string[] | undefined,
  variants: AppliedVariant[],
  palette: typeof edgePalettes.light,
  focused?: string,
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
        ? palette.routes[variants.length > 5 ? 0 : focusIndex]
        : variants.length > 5
          ? palette.normal
          : members.length > 1
            ? variants.length === 2
              ? pairComparison
                ? palette.normal
                : palette.shared
              : palette.normal
            : (palette.routes[variants.indexOf(members[0])] ?? palette.normal),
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
    direction: LayoutDirection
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
      <Handle
        type="target"
        position={data.direction === "vertical" ? Position.Top : Position.Left}
        isConnectable={false}
      />
      <strong>{data.label}</strong>
      <span className="pm-badge pm-soft">{number(data.count)}</span>
      {data.membership.text && (
        <small style={{ color: data.membership.color }}>
          {data.membership.text}
        </small>
      )}
      <Handle
        type="source"
        position={
          data.direction === "vertical" ? Position.Bottom : Position.Right
        }
        isConnectable={false}
      />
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

function defaultDetail(count: number, limit: number) {
  return count > limit ? Math.max(1, Math.floor((limit / count) * 100)) : 100
}

interface Props {
  graph: Analysis["graph"]
  layout: ElkNode
  direction: LayoutDirection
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
  direction,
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
  const { colorMode } = useColorMode()
  const palette = edgePalettes[colorMode === "dark" ? "dark" : "light"]
  const [mapFocus, setMapFocus] = useState("")
  const canShowShared =
    comparison.length > 1 &&
    graph.edges.some(({ variant_ids }) =>
      matchesFocus(variant_ids, sharedFocus),
    )
  const focused =
    mapFocus === sharedFocus
      ? canShowShared
        ? mapFocus
        : undefined
      : comparison.some(({ id }) => id === mapFocus)
        ? mapFocus
        : undefined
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
                direction,
                count: node.event_count,
                membership:
                  focusedRoute && route
                    ? {
                        text: "",
                        color: palette.routes[0],
                        dimmed: !route.nodes.has(node.id),
                      }
                    : focused === sharedFocus
                      ? {
                          ...membership(node.variant_ids, comparison, palette),
                          dimmed: !sharedNodes.has(node.id),
                        }
                      : membership(
                          node.variant_ids,
                          comparison,
                          palette,
                          focused,
                        ),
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
    direction,
    visibleGraph.nodes,
    comparison,
    focused,
    selectedEdge,
    route,
    focusedRoute,
    sharedNodes,
    palette,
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
              color: route.edges.has(id) ? palette.routes[0] : palette.normal,
              dimmed: !route.edges.has(id),
            }
          : membership(edge.variant_ids, comparison, palette, focused)
      const selected = id === activeEdge
      const breaches =
        breachCount.get(
          JSON.stringify([labels.get(edge.source), labels.get(edge.target)]),
        ) ?? 0
      const color =
        breaches && !comparison.length
          ? palette.breach
          : selected && !member.text
            ? palette.selected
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
          labelBgStyle: {
            fill: "var(--pm-surface)",
            stroke: selected ? color : "var(--pm-line)",
          },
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
    palette,
  ])

  return (
    <ReactFlowProvider key={direction}>
      <div className="pm-map-options">
        <details className="pm-map-detail-level">
          <summary>
            Детализация · {nodes.length}/{graph.nodes.length} действий ·{" "}
            {edges.length}/{graph.edges.length} переходов
          </summary>
          <div className="pm-map-detail-sliders">
            <MapDetailSlider
              label="Переходы"
              value={transitionDetail}
              onCommit={setTransitionDetail}
            />
            <MapDetailSlider
              label="Действия"
              value={activityDetail}
              onCommit={setActivityDetail}
            />
          </div>
        </details>
        {comparison.length > 0 && (
          <label className="pm-map-focus">
            Подсветка
            <select
              value={focused ?? ""}
              onChange={(event) => setMapFocus(event.currentTarget.value)}
            >
              <option value="">Без подсветки</option>
              {comparison.map(({ id, label, number }) => (
                <option key={id} value={id}>
                  {label
                    ? `Маршрут ${label} · №${number}`
                    : `Сценарий №${number}`}
                </option>
              ))}
              {comparison.length > 1 && (
                <option value={sharedFocus} disabled={!canShowShared}>
                  {canShowShared ? "Общие переходы" : "Нет общих переходов"}
                </option>
              )}
            </select>
          </label>
        )}
      </div>
      <ReactFlow<MapNode, MapEdge>
        colorMode={colorMode}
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
        <Background color="var(--pm-grid)" gap={22} size={1} />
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
