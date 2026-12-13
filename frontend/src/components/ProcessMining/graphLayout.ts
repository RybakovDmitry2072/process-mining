import ELK, { type ElkNode, type ElkPoint } from "elkjs/lib/elk-api.js"
import ElkWorker from "elkjs/lib/elk-worker.min.js?worker"
import { type Analysis, edgeId } from "./model"

let elk: InstanceType<typeof ELK> | undefined
export const nodeWidth = 176
export const nodeHeight = 56
export type LayoutDirection = "horizontal" | "vertical"

type LayoutEdge = NonNullable<ElkNode["edges"]>[number]

function simpleRouteLayout(
  ids: string[],
  edges: LayoutEdge[],
  main: string[],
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

  const points = new Map(
    ids.map((id) => {
      const branch = branches.get(id)
      return [
        id,
        {
          x: 16 + (mainColumns.get(branch ?? id) ?? 0) * (nodeWidth + 116),
          y: branch ? 207 : 65,
        },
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
        startPoint = { x: from.x + 62, y: from.y }
        endPoint = { x: from.x + 114, y: from.y }
        const loopY = from.y - 34
        bendPoints = [
          { x: startPoint.x, y: loopY },
          { x: endPoint.x, y: loopY },
        ]
      } else if (from.y === to.y) {
        startPoint = { x: from.x + nodeWidth, y: from.y + nodeHeight / 2 }
        endPoint = { x: to.x, y: to.y + nodeHeight / 2 }
      } else {
        const goingDown = from.y < to.y
        const x = from.x + (goingDown ? 49 : 127)
        startPoint = { x, y: from.y + (goingDown ? nodeHeight : 0) }
        endPoint = { x, y: to.y + (goingDown ? 0 : nodeHeight) }
      }
      return {
        ...edge,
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
      sources: [edge.source],
      targets: [edge.target],
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  return {
    queryKey: [
      "graph-layout",
      direction,
      nodes,
      edges.map(({ id }) => id),
      main,
    ],
    enabled: !!analysis,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<ElkNode> => {
      if (!nodes.length) return { id: "process", children: [], edges: [] }
      if (direction === "horizontal") {
        const aligned = simpleRouteLayout(nodes, edges, main)
        if (aligned) return aligned
      }
      elk ??= new ELK({ workerFactory: () => new ElkWorker() })
      return elk.layout<ElkNode>({
        id: "process",
        layoutOptions: {
          "elk.algorithm": "layered",
          "elk.direction": direction === "vertical" ? "DOWN" : "RIGHT",
          "elk.edgeRouting": "ORTHOGONAL",
          "elk.spacing.nodeNode": "86",
          "elk.layered.spacing.nodeNodeBetweenLayers": "130",
          "elk.layered.spacing.edgeNodeBetweenLayers": "24",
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
