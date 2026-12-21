import {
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
import type { ElkNode } from "elkjs/lib/elk-api.js"
import {
  type CSSProperties,
  type ReactNode,
  useMemo,
  useRef,
  useState,
} from "react"
import { FiAlertTriangle } from "react-icons/fi"
import type { TransitionSlaResult } from "@/client"
import { useColorMode } from "@/components/ui/color-mode"
import { ActivityIcon, roleNames } from "./ActivityIcon"
import { MapCamera } from "./MapCamera"
import { edgeGeometry, mapStages } from "./mapGeometry"
import { type OperationRole, operationRoles } from "./operationRoles"
import { useMapPresence } from "./useMapPresence"
import "./processMap.css"
import { CanvasGrid } from "./CanvasGrid"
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
    normal: "#2657e8",
    feedback: "#e79a42",
    selected: "#2657e8",
    breach: "#a4480e",
  },
  dark: {
    routes: ["#a4afff", "#6bd4c4", "#f0b879", "#eea2cc", "#b4d38b"],
    shared: "#c5a5ef",
    normal: "#9abaff",
    feedback: "#f6b363",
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

type MapNode = Node<
  {
    label: string
    direction: LayoutDirection
    count: number
    active: boolean
    highlighted: boolean
    role: OperationRole
    hasBreach: boolean
    delay: number
    pinned: boolean
    toggle: () => void
    membership: ReturnType<typeof membership>
  },
  "process"
>
type MapEdge = Edge<
  {
    geometry: ReturnType<typeof edgeGeometry>
    item: GraphEdge
    pulse?: number
    delay: number
    feedback: boolean
    highlighted: boolean
    contextHighlighted: boolean
    pinnedNode?: string
    lines: string[]
    breaches: number
  },
  "transition"
>

function ActivityNode({ data }: NodeProps<MapNode>) {
  const { membership: member, label, direction, role } = data
  const description = data.hasBreach
    ? `${roleNames[role]} · Нарушение SLA на входящем переходе`
    : roleNames[role]
  return (
    <div
      className="pm-activity"
      data-dimmed={member.dimmed && !data.active}
      style={{ "--delay": `${data.delay}ms` } as CSSProperties}
    >
      <Handle
        type="target"
        position={direction === "vertical" ? Position.Top : Position.Left}
        isConnectable={false}
      />
      <button
        type="button"
        className="pm-map-card nodrag nopan"
        data-role={role}
        data-active={data.active || data.highlighted}
        title={`${label} · ${description}`}
        aria-description={description}
        aria-pressed={data.pinned}
        onClick={data.toggle}
        onKeyDown={(event) => {
          if (event.key === "Escape" && data.pinned) data.toggle()
        }}
        style={
          member.text
            ? ({ "--tone": member.color } as CSSProperties)
            : undefined
        }
      >
        <ActivityIcon role={role} />
        <span className="pm-operation">
          <strong>{label}</strong>
          <span key={data.count}>
            {number(data.count)}
            {data.hasBreach && (
              <FiAlertTriangle className="pm-sla-alert" aria-hidden="true" />
            )}
          </span>
          {member.text && <small>{member.text}</small>}
        </span>
      </button>
      <Handle
        type="source"
        position={direction === "vertical" ? Position.Bottom : Position.Right}
        isConnectable={false}
      />
    </div>
  )
}

function TransitionEdge({ id, data, style, markerEnd }: EdgeProps<MapEdge>) {
  if (!data) return null
  const {
    geometry,
    feedback,
    lines,
    highlighted,
    contextHighlighted,
    pinnedNode,
    pulse,
    breaches,
  } = data
  const width = Math.max(
    ...lines.map((line) =>
      Array.from(line).reduce(
        (w, char) => w + (/\s|·/.test(char) ? 4 : char === "№" ? 12 : 8.6),
        16,
      ),
    ),
  )
  const height = 26 + 16 * (lines.length - 1)
  return (
    <g
      className="pm-process-edge"
      data-feedback={feedback}
      data-highlighted={highlighted}
      data-dimmed={style?.opacity !== 1}
      style={
        {
          "--delay": `${data.delay}ms`,
          "--edge-color": style?.stroke,
        } as CSSProperties
      }
    >
      <path d={geometry.path} className="pm-edge-halo" />
      <BaseEdge
        id={id}
        path={geometry.path}
        markerEnd={markerEnd}
        style={style}
        pathLength={feedback ? undefined : 1}
        interactionWidth={30}
      />
      <path
        key={String(contextHighlighted)}
        className="pm-edge-flow"
        d={geometry.path}
        pathLength={100}
        data-replay={contextHighlighted}
      />
      {pinnedNode !== undefined && (
        <path
          key={`node-${pinnedNode}`}
          className="pm-edge-flow pm-edge-node-pulse"
          d={geometry.path}
          pathLength={100}
          data-replay="true"
        />
      )}
      {pulse !== undefined && (
        <path
          key={pulse}
          className="pm-edge-flow pm-edge-pulse"
          d={geometry.path}
          pathLength={100}
          data-replay="true"
          data-selected="true"
        />
      )}
      <g
        className="react-flow__edge-textwrapper"
        style={{
          transform: `translate(${geometry.x}px, ${geometry.y}px)`,
        }}
      >
        <g className="pm-transition-value">
          <rect
            className="react-flow__edge-textbg"
            x={-width / 2}
            y={-height / 2}
            width={width}
            height={height}
            rx={7}
          />
          {lines.map((line, i) => (
            <text
              key={line}
              className="react-flow__edge-text"
              data-breach={!!breaches && i === lines.length - 1}
              x={0}
              y={5 + (i - (lines.length - 1) / 2) * 16}
              textAnchor="middle"
            >
              {line}
            </text>
          ))}
        </g>
      </g>
    </g>
  )
}

const nodeTypes = { process: ActivityNode }
const edgeTypes = { transition: TransitionEdge }

function defaultDetail(count: number, limit: number) {
  return count > limit ? Math.max(1, Math.floor((limit / count) * 100)) : 100
}

interface Props {
  fullGraph?: Analysis["graph"]
  graph: Analysis["graph"]
  summary: Analysis["summary"]
  layout: ElkNode
  direction: LayoutDirection
  pulse: number
  comparison: AppliedVariant[]
  focusedRoute?: string[]
  mainRoute?: string[]
  cameraTarget?: string[]
  slaResults?: TransitionSlaResult[]
  mode: "frequency" | "time"
  optionsId: string
  optionsHidden: boolean
  optionsToggle: ReactNode
  activeEdge: string | undefined
  showEdge: (edge: GraphEdge) => void
}

export function ProcessMap({
  graph,
  summary,
  fullGraph = graph,
  layout,
  direction,
  pulse,
  comparison,
  focusedRoute,
  mainRoute,
  cameraTarget,
  slaResults,
  mode,
  optionsId,
  optionsHidden,
  optionsToggle,
  activeEdge,
  showEdge,
}: Props) {
  const { colorMode } = useColorMode()
  const palette = edgePalettes[colorMode === "dark" ? "dark" : "light"]
  const [mapFocus, setMapFocus] = useState("")
  const toolsRef = useRef<HTMLDivElement>(null)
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

  const roles = useMemo(() => operationRoles(fullGraph), [fullGraph])
  const breachedTargets = useMemo(
    () =>
      new Set(
        slaResults
          ?.filter((rule) => rule.breach_count > 0)
          .map((rule) => rule.to_activity),
      ),
    [slaResults],
  )
  const [pinned, setPinned] = useState<string>()
  const stages = useMemo(
    () => mapStages(graph, layout, direction, roles, route?.nodes),
    [graph, layout, direction, roles, route],
  )
  const nodes = useMemo<MapNode[]>(() => {
    const positions = new Map(
      layout.children?.map((node) => [
        node.id,
        { x: node.x ?? 0, y: node.y ?? 0 },
      ]),
    )
    // ELK fixes the box size. Keep handles available synchronously so React Flow
    // doesn't unmount edges between a data update and the next measurement.
    const vertical = direction === "vertical"
    const handles: MapNode["handles"] = [
      {
        type: "target",
        position: vertical ? Position.Top : Position.Left,
        x: vertical ? nodeWidth / 2 : 0,
        y: vertical ? 0 : nodeHeight / 2,
      },
      {
        type: "source",
        position: vertical ? Position.Bottom : Position.Right,
        x: vertical ? nodeWidth / 2 : nodeWidth,
        y: vertical ? nodeHeight : nodeHeight / 2,
      },
    ]
    return visibleGraph.nodes.flatMap((node) => {
      const position = positions.get(node.id)
      return position
        ? [
            {
              id: node.id,
              position,
              type: "process",
              handles,
              width: nodeWidth,
              height: nodeHeight,
              data: {
                label: node.label,
                delay: stages.delay(node.id),
                role: roles.get(node.id) ?? "main",
                hasBreach: breachedTargets.has(node.label),
                pinned: pinned === node.id,
                toggle: () =>
                  setPinned((current) =>
                    current === node.id ? undefined : node.id,
                  ),
                highlighted:
                  !!(focusedRoute && route?.nodes.has(node.id)) ||
                  (focused === sharedFocus
                    ? sharedNodes.has(node.id)
                    : !!focused && matchesFocus(node.variant_ids, focused)),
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
    roles,
    breachedTargets,
    comparison,
    focused,
    selectedEdge,
    route,
    focusedRoute,
    sharedNodes,
    palette,
    stages,
    pinned,
  ])

  const edges = useMemo<MapEdge[]>(() => {
    const labels = new Map(graph.nodes.map((node) => [node.id, node.label]))
    const breachCount = new Map(
      slaResults?.map((rule) => [
        JSON.stringify([rule.from_activity, rule.to_activity]),
        rule.breach_count,
      ]),
    )
    const sections = new Map(layout.edges?.map((edge) => [edge.id, edge]))
    return visibleGraph.edges.flatMap((edge) => {
      const id = edgeId(edge)
      const placed = sections.get(id)
      const section = placed?.sections?.[0]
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
      const feedback = stages.returns.has(id)
      const pinnedNode =
        pinned === edge.source || pinned === edge.target ? pinned : undefined
      const contextHighlighted =
        (!!focusedRoute && !!route?.edges.has(id)) ||
        (focused !== undefined && !member.dimmed)
      const highlighted =
        selected || pinnedNode !== undefined || contextHighlighted
      const color =
        breaches && !comparison.length
          ? palette.breach
          : selected && !member.text
            ? palette.selected
            : feedback && !comparison.length
              ? palette.feedback
              : member.color
      const width = Math.min(
        2.6,
        1.8 + Math.log10(Math.max(edge.occurrence_count, 1)) * 0.22,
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
            geometry: edgeGeometry(section, placed?.labels?.[0]),
            feedback,
            highlighted,
            contextHighlighted,
            pinnedNode,
            breaches,
            delay: stages.delay(edge.source),
            lines: [
              metric,
              member.text,
              breaches ? `SLA: ${number(breaches)}` : "",
            ].filter(Boolean),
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
          style: {
            stroke: color,
            "--pm-edge-width": highlighted ? 3.2 : width,
            opacity: member.dimmed && !selected ? 0.3 : 1,
          } as CSSProperties,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color,
            width: 27,
            height: 25,
            markerUnits: "userSpaceOnUse",
          },
          zIndex: selected ? 3 : highlighted ? 2 : member.dimmed ? 0 : 1,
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
    stages,
    pinned,
  ])

  const renderedNodes = useMapPresence(nodes)
  const renderedEdges = useMapPresence(edges)
  const pinnedNode = nodes.find((node) => node.id === pinned)
  return (
    <ReactFlowProvider>
      <div className="pm-map-panel-row" id={optionsId} inert={optionsHidden}>
        <div className="pm-map-panel-content">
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
        </div>
      </div>
      {optionsToggle}
      <ReactFlow<MapNode, MapEdge>
        colorMode={colorMode}
        nodes={renderedNodes}
        edges={renderedEdges}
        onPaneClick={() => setPinned(undefined)}
        elementsSelectable={false}
        deleteKeyCode={null}
        zoomOnScroll={false}
        preventScrolling={false}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        minZoom={0.005}
        maxZoom={2.5}
        zoomOnDoubleClick={false}
        onEdgeClick={(_, edge) => {
          if (edge.data) showEdge(edge.data.item)
        }}
      >
        <CanvasGrid dots />
        {pinnedNode && (
          <output className="pm-pinned-operation">
            {pinnedNode.data.label} · {number(pinnedNode.data.count)}
          </output>
        )}
      </ReactFlow>
      <div
        className="pm-canvas-tools pm-map-tools"
        data-overlay="true"
        ref={toolsRef}
      >
        <div className="pm-canvas-caption pm-map-stats">
          <span>
            События <strong>{number(summary.event_count)}</strong>
          </span>
          <span>
            Экземпляры <strong>{number(summary.case_count)}</strong>
          </span>
          <span>
            Сценарии <strong>{number(summary.variant_count)}</strong>
          </span>
        </div>
        <div className="pm-map-navigation">
          {(nodes.length > 7 || edges.length > 12) && (
            <MiniMap
              className="pm-map-minimap"
              style={{ width: 120, height: 44 }}
              ariaLabel="Мини-карта процесса"
              nodeBorderRadius={12}
              nodeColor={(node) =>
                node.data.active || node.data.highlighted
                  ? palette.selected
                  : "var(--pm-muted)"
              }
              maskColor="color-mix(in srgb, var(--pm-soft) 65%, transparent)"
              pannable
              zoomable
            />
          )}
          <MapCamera
            direction={direction}
            layout={layout}
            toolsRef={toolsRef}
            nodes={nodes}
            edges={edges}
            cameraTarget={cameraTarget}
            selectedIds={
              selectedEdge
                ? [selectedEdge.source, selectedEdge.target]
                : undefined
            }
          />
        </div>
      </div>
    </ReactFlowProvider>
  )
}
