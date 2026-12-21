import { type Edge, type Node, useReactFlow, useStore } from "@xyflow/react"
import type { ElkNode } from "elkjs/lib/elk-api.js"
import { type RefObject, useCallback, useLayoutEffect, useRef } from "react"
import { CanvasControls } from "./CanvasControls"
import type { LayoutDirection } from "./graphLayout"

interface Props {
  layout: ElkNode
  direction: LayoutDirection
  nodes: Node[]
  edges: Edge[]
  toolsRef: RefObject<HTMLDivElement | null>
  selectedIds?: string[]
  cameraTarget?: string[]
}

export function MapCamera({
  layout,
  direction,
  nodes,
  edges,
  toolsRef,
  selectedIds,
  cameraTarget,
}: Props) {
  const { setViewport } = useReactFlow()
  const width = useStore((state) => state.width)
  const height = useStore((state) => state.height)
  const previous = useRef<LayoutDirection | undefined>(undefined)
  const fit = useCallback(
    (overview: boolean, animate: boolean) => {
      const availableHeight = height - (toolsRef.current?.offsetHeight ?? 0)
      if (availableHeight <= 0) return Promise.resolve(false)

      const ids = new Set(edges.map((edge) => edge.id))
      const vertical = direction === "vertical"
      let left = Infinity,
        top = Infinity,
        right = -Infinity,
        bottom = -Infinity
      function include(x: number, y: number, w = 0, h = 0) {
        left = Math.min(left, x)
        right = Math.max(right, x + w)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y + h)
      }
      for (const n of nodes)
        include(n.position.x, n.position.y, n.width, n.height)
      for (const edge of layout.edges ?? []) {
        if (!ids.has(edge.id)) continue
        for (const point of edge.sections?.[0].bendPoints ?? [])
          include(point.x - 12, point.y - 22, 24, 44)
        for (const label of edge.labels ?? [])
          include(label.x ?? 0, label.y ?? 0, label.width, label.height)
      }

      const margin = width < 600 ? 12 : 36
      const fitZoom = Math.min(
        (width - 2 * margin) / (right - left),
        (availableHeight - 2 * margin) / (bottom - top),
        1,
      )
      // Two adjacent branches still fit on a narrow phone. On long routes
      // start at a readable scale and keep the overview one action away.
      const overviewThreshold = width < 370 ? 0.48 : 0.57
      const zoom =
        overview || fitZoom >= overviewThreshold
          ? Math.max(0.005, fitZoom)
          : width < 600
            ? 0.82
            : 0.86
      let x = (width - (left + right) * zoom) / 2
      let y = (availableHeight - (top + bottom) * zoom) / 2
      if (!overview && zoom > fitZoom) {
        const start = nodes.reduce((first, n) =>
          n.position[vertical ? "y" : "x"] <
          first.position[vertical ? "y" : "x"]
            ? n
            : first,
        )
        x = vertical
          ? width / 2 - (start.position.x + (start.width ?? 0) / 2) * zoom
          : margin - left * zoom
        y = vertical
          ? margin - top * zoom
          : bottom * zoom - top * zoom < availableHeight
            ? y
            : availableHeight / 2 -
              (start.position.y + (start.height ?? 0) / 2) * zoom
      }
      return setViewport(
        { x, y, zoom },
        {
          duration:
            animate && !matchMedia("(prefers-reduced-motion: reduce)").matches
              ? 270
              : 0,
          interpolate: "linear",
        },
      )
    },
    [direction, layout, edges, nodes, height, width, toolsRef, setViewport],
  )
  useLayoutEffect(() => {
    if (!width || !height || !nodes.length || previous.current === direction)
      return
    void fit(false, !!previous.current)
    previous.current = direction
  }, [fit, direction, width, height, nodes.length])
  return (
    <CanvasControls
      canFit={nodes.length > 0}
      cameraTarget={cameraTarget}
      selectedIds={selectedIds}
      onFit={() => fit(true, true)}
    />
  )
}
