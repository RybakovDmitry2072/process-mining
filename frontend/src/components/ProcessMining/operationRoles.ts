import type { Analysis } from "./model"

export type OperationRole =
  | "start"
  | "main"
  | "split"
  | "merge"
  | "return"
  | "loop"
  | "end"

export function operationRoles(graph: Analysis["graph"]) {
  const outgoing = new Map<string, Set<string>>()
  const incoming = new Map<string, number>()
  const loops = new Set<string>()
  for (const { source, target } of graph.edges) {
    if (source === target) {
      loops.add(source)
      continue
    }
    const targets = outgoing.get(source) ?? new Set<string>()
    if (targets.has(target)) continue
    targets.add(target)
    outgoing.set(source, targets)
    incoming.set(target, (incoming.get(target) ?? 0) + 1)
  }

  // Follow frequent transitions first (API order). Only an edge back to an
  // ancestor closes a cycle. A link to a completed branch is a normal merge.
  const visited = new Set<string>()
  const active = new Set<string>()
  const returns = new Set<string>()
  function visit(root: string) {
    if (visited.has(root)) return
    const stack = [{ id: root, next: outgoing.get(root)?.values() }]
    visited.add(root)
    active.add(root)
    while (stack.length) {
      const { id, next } = stack[stack.length - 1]
      const target = next?.next().value
      if (target === undefined) {
        active.delete(id)
        stack.pop()
      } else if (active.has(target)) {
        returns.add(id)
      } else if (!visited.has(target)) {
        visited.add(target)
        active.add(target)
        stack.push({ id: target, next: outgoing.get(target)?.values() })
      }
    }
  }
  for (const { id } of graph.nodes) if (!incoming.has(id)) visit(id)
  // Closed components may have no entry node.
  for (const { id } of graph.nodes) visit(id)

  const roles = new Map<string, OperationRole>()
  for (const { id } of graph.nodes) {
    const inputs = incoming.get(id) ?? 0
    const outputs = outgoing.get(id)?.size ?? 0
    if (loops.has(id)) roles.set(id, "loop")
    else if (!inputs) roles.set(id, "start")
    else if (!outputs) roles.set(id, "end")
    else if (returns.has(id)) roles.set(id, "return")
    else if (outputs > 1) roles.set(id, "split")
    else if (inputs > 1) roles.set(id, "merge")
    else roles.set(id, "main")
  }
  return roles
}
