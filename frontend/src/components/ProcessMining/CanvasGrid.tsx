import { Background, BackgroundVariant } from "@xyflow/react"
import { useId } from "react"

export function CanvasGrid() {
  const patternId = useId()
  return (
    <Background
      id={patternId}
      variant={BackgroundVariant.Lines}
      gap={80}
      lineWidth={1}
      color="var(--pm-grid)"
      style={{ opacity: 0.55 }}
    />
  )
}
