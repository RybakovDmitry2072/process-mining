import type { Edge, Node } from "@xyflow/react"
import { useEffect, useState } from "react"

// React Flow must see the retiring items in the same commit as the incoming
// graph. Preserve DOM order during the fade so interrupted exits can reverse.
export function useMapPresence<T extends Node | Edge>(items: T[]) {
  const [frame, setFrame] = useState({ items, rendered: items })
  if (frame.items !== items) {
    const live = new Map(items.map((item) => [item.id, item]))
    let rendered = items
    if (
      !matchMedia("(prefers-reduced-motion: reduce)").matches &&
      frame.rendered.some((item) => !live.has(item.id))
    ) {
      rendered = frame.rendered.map((item) => {
        const current = live.get(item.id)
        live.delete(item.id)
        return (
          current ?? {
            ...item,
            className: "pm-map-exit",
            focusable: false,
            domAttributes: { "aria-hidden": true, inert: true },
          }
        )
      })
      rendered.push(...live.values())
    }
    setFrame({ items, rendered })
  }
  useEffect(() => {
    if (frame.rendered === frame.items) return
    const timer = window.setTimeout(
      () => setFrame((current) => ({ ...current, rendered: current.items })),
      140,
    )
    return () => window.clearTimeout(timer)
  }, [frame])
  return frame.rendered
}
