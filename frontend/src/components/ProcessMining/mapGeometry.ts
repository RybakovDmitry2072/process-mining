import type { ElkEdgeSection, ElkLabel, ElkNode } from "elkjs/lib/elk-api.js"
import type { LayoutDirection } from "./graphLayout"
import { type Analysis, edgeId } from "./model"
import type { OperationRole } from "./operationRoles"

export function edgeGeometry(section: ElkEdgeSection, label?: ElkLabel) {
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
  const { startPoint, endPoint } = section
  let path = `M ${startPoint.x},${startPoint.y}`
  // Match SVG commands across straight, bent and feedback paths for CSS interpolation.
  for (let i = points.length - 2; i < 6; i++) {
    path += ` L ${startPoint.x},${startPoint.y} Q ${startPoint.x},${startPoint.y} ${startPoint.x},${startPoint.y}`
  }
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i]
    const before = segments[i - 1]
    const after = segments[i]
    const radius = Math.min(24, before.length / 2, after.length / 2)
    if (!radius) continue
    const x1 = point.x + ((before.from.x - point.x) * radius) / before.length
    const y1 = point.y + ((before.from.y - point.y) * radius) / before.length
    const x2 = point.x + ((after.to.x - point.x) * radius) / after.length
    const y2 = point.y + ((after.to.y - point.y) * radius) / after.length
    path += ` L ${x1},${y1} Q ${point.x},${point.y} ${x2},${y2}`
  }
  path += ` L ${endPoint.x},${endPoint.y}`
  return {
    path,
    x:
      label?.x != null
        ? label.x + (label.width ?? 0) / 2
        : (longest.from.x + longest.to.x) / 2,
    y:
      label?.y != null
        ? label.y + (label.height ?? 0) / 2
        : (longest.from.y + longest.to.y) / 2,
  }
}

export function mapStages(
  graph: Analysis["graph"],
  layout: ElkNode,
  direction: LayoutDirection,
  roles: ReadonlyMap<string, OperationRole>,
  main?: Set<string | undefined>,
) {
  const axis = direction === "vertical" ? "y" : "x"
  const positions = new Map(layout.children?.map((n) => [n.id, n[axis] ?? 0]))
  const levels = [...new Set(positions.values())].sort((a, b) => a - b)
  const delays = new Map(
    levels.map((value, i) => [
      value,
      Math.round(i * Math.min(90, 400 / Math.max(1, levels.length - 1))),
    ]),
  )
  const branches = new Set<string>()
  const returns = new Set<string>()
  const paired = new Set(graph.edges.map(edgeId))
  for (const edge of graph.edges) {
    const { source, target } = edge
    const offset = (positions.get(target) ?? 0) - (positions.get(source) ?? 0)
    if (offset === 0 && main?.has(source) && !main.has(target))
      branches.add(target)
    if (
      source === target ||
      offset < 0 ||
      ((roles.get(source) === "return" || roles.get(target) === "return") &&
        paired.has(`${target}:${source}`)) ||
      (offset === 0 && main?.has(target) && !main.has(source))
    ) {
      returns.add(edgeId(edge))
    }
  }
  const delay = (id: string) =>
    (delays.get(positions.get(id) ?? 0) ?? 0) + (branches.has(id) ? 85 : 0)
  return { delay, returns }
}
