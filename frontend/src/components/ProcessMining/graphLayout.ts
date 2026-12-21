import ELK, { type ElkNode, type ElkPoint } from "elkjs/lib/elk-api.js"
import ElkWorker from "elkjs/lib/elk-worker.min.js?worker"
import { type Analysis, duration, edgeId, number } from "./model"

let elk: InstanceType<typeof ELK> | undefined
export const nodeWidth = 208
export const nodeHeight = 82
export type LayoutDirection = "horizontal" | "vertical"

type LayoutEdge = NonNullable<ElkNode["edges"]>[number]

function simpleRouteLayout(
  ids: string[],
  edges: LayoutEdge[],
  main: string[],
  direction: LayoutDirection,
): ElkNode | undefined {
  if (main.length < 2) return
  const mainColumns = new Map(main.map((id, index) => [id, index]))
  const branches = new Map<string, string>()
  const usedColumns = new Set<string>()

  for (const {
    sources: [source],
    targets: [target],
  } of edges) {
    if (source === target) continue
    const sourceColumn = mainColumns.get(source)
    const targetColumn = mainColumns.get(target)
    if (sourceColumn !== undefined && targetColumn !== undefined) {
      if (targetColumn !== sourceColumn + 1) return
      continue
    }
    const root = sourceColumn !== undefined ? source : target
    const side = sourceColumn !== undefined ? target : source
    if (!mainColumns.has(root)) return
    if (branches.get(side) === root) continue
    if (branches.has(side) || usedColumns.has(root)) return
    branches.set(side, root)
    usedColumns.add(root)
  }
  if (main.length + branches.size !== ids.length) return

  const vertical = direction === "vertical"
  const pairedEdges = new Set(edges.map((edge) => edge.id))
  const gap = edges.reduce(
    (size, edge) => Math.max(size, (edge.labels?.[0].width ?? 0) + 32),
    100,
  )
  const points = new Map(
    ids.map((id) => {
      const branch = branches.get(id)
      const index = mainColumns.get(branch ?? id) ?? 0
      return [
        id,
        vertical
          ? { x: branch ? nodeWidth + gap : 0, y: index * (nodeHeight + 76) }
          : { x: index * (nodeWidth + gap), y: branch ? nodeHeight + 118 : 0 },
      ]
    }),
  )
  const children = ids.map((id) => ({
    id,
    ...points.get(id),
    width: nodeWidth,
    height: nodeHeight,
  }))
  return {
    id: "process",
    children,
    edges: edges.map((edge) => {
      const [source] = edge.sources
      const [target] = edge.targets
      const from = points.get(source)!
      const to = points.get(target)!
      let startPoint: ElkPoint
      let endPoint: ElkPoint
      let bendPoints: ElkPoint[] = []
      if (source === target) {
        // Keep a branch's self-loop on its outer face, away from the return lane.
        const side = branches.has(source) ? 1 : -1
        if (vertical) {
          const x = from.x + (side > 0 ? nodeWidth : 0)
          const loopX = x + side * Math.max(44, gap / 2)
          startPoint = { x, y: from.y + 14 }
          endPoint = { x, y: from.y + nodeHeight - 14 }
          bendPoints = [
            { x: loopX, y: startPoint.y },
            { x: loopX, y: endPoint.y },
          ]
        } else {
          const y = from.y + (side > 0 ? nodeHeight : 0)
          startPoint = { x: from.x + 42, y }
          endPoint = { x: from.x + nodeWidth - 42, y }
          bendPoints = [
            { x: startPoint.x, y: y + side * 52 },
            { x: endPoint.x, y: y + side * 52 },
          ]
        }
      } else {
        const paired = pairedEdges.has(`${target}:${source}`)
        if (from.y === to.y) {
          const right = from.x < to.x
          const y =
            from.y + (paired ? (right ? 15 : nodeHeight - 15) : nodeHeight / 2)
          startPoint = { x: from.x + (right ? nodeWidth : 0), y }
          endPoint = { x: to.x + (right ? 0 : nodeWidth), y }
        } else {
          const down = from.y < to.y
          const x =
            from.x + (paired ? (down ? 36 : nodeWidth - 36) : nodeWidth / 2)
          startPoint = { x, y: from.y + (down ? nodeHeight : 0) }
          endPoint = { x, y: to.y + (down ? 0 : nodeHeight) }
        }
      }
      const label = edge.labels?.[0]
      const middle = source === target ? bendPoints : [startPoint, endPoint]
      return {
        ...edge,
        labels: label
          ? [
              {
                ...label,
                x: (middle[0].x + middle[1].x - (label.width ?? 0)) / 2,
                y: (middle[0].y + middle[1].y - (label.height ?? 0)) / 2,
              },
            ]
          : [],
        sections: [{ id: edge.id, startPoint, endPoint, bendPoints }],
      }
    }),
  }
}

export function graphLayoutOptions(
  analysis: Analysis | undefined,
  direction: LayoutDirection,
) {
  const nodesInGraph = analysis?.graph.nodes ?? []
  const activities = analysis?.variants?.[0]?.activities ?? []
  const ids = new Map(nodesInGraph.map(({ id, label }) => [label, id]))
  const main: string[] = []
  const positions = new Map<string, number>()
  for (const activity of activities) {
    const id = ids.get(activity)
    if (id === undefined) continue
    const position = positions.get(id)
    if (position === undefined) {
      positions.set(id, main.length)
      main.push(id)
    } else {
      for (const removed of main.splice(position + 1)) positions.delete(removed)
    }
  }
  const mainEdges = new Set(
    main.slice(1).map((id, index) => `${main[index]}:${id}`),
  )
  const nodes = nodesInGraph.map(({ id }) => id).sort()
  const edges = (analysis?.graph.edges ?? [])
    .map((edge) => ({
      id: edgeId(edge),
      // Reserve both metrics in the same layout. Changing units must not move nodes.
      labels: [
        {
          text: edgeId(edge),
          width: Math.max(
            edge.variant_ids?.length ? 134 : 68,
            Math.max(
              number(edge.occurrence_count).length,
              duration(edge.median_interval_seconds).length,
            ) *
              8 +
              14,
          ),
          height: edge.variant_ids?.length ? 58 : 40,
          layoutOptions: {
            "elk.edgeLabels.inline": "true",
            "elk.edgeLabels.placement": "CENTER",
          },
        },
      ],
      sources: [edge.source],
      targets: [edge.target],
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  return {
    queryKey: [
      "graph-layout",
      direction,
      nodes,
      edges.map(({ id, labels: [size] }) => [id, size.width, size.height]),
      main,
    ],
    enabled: !!analysis,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<ElkNode> => {
      if (!nodes.length) return { id: "process", children: [], edges: [] }
      const aligned = simpleRouteLayout(nodes, edges, main, direction)
      if (aligned) return aligned
      elk ??= new ELK({ workerFactory: () => new ElkWorker() })
      return elk.layout<ElkNode>({
        id: "process",
        layoutOptions: {
          "elk.algorithm": "layered",
          "elk.direction": direction === "vertical" ? "DOWN" : "RIGHT",
          "elk.edgeRouting": "ORTHOGONAL",
          "elk.spacing.nodeNode": "86",
          "elk.spacing.edgeNode": "32",
          "elk.spacing.edgeEdge": "26",
          "elk.layered.spacing.nodeNodeBetweenLayers": "22",
          "elk.layered.spacing.edgeNodeBetweenLayers": "22",
          "elk.layered.spacing.edgeEdgeBetweenLayers": "22",
          "elk.layered.feedbackEdges": "true",
        },
        children: nodes.map((id) => ({
          id,
          width: nodeWidth,
          height: nodeHeight,
        })),
        edges: edges.map((edge) =>
          mainEdges.has(edge.id)
            ? {
                ...edge,
                layoutOptions: {
                  "elk.layered.priority.direction": "16",
                  "elk.layered.priority.straightness": "16",
                  "elk.layered.priority.shortness": "16",
                },
              }
            : edge,
        ),
      })
    },
  }
}
