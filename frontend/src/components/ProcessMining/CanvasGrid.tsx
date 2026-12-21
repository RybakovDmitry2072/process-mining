import { Background, BackgroundVariant } from "@xyflow/react"
import { useId } from "react"

export function CanvasGrid({ dots = false }: { dots?: boolean }) {
  const patternId = useId()
  return (
    <Background
      id={patternId}
      variant={dots ? BackgroundVariant.Dots : BackgroundVariant.Lines}
      gap={dots ? 18 : 80}
      size={dots ? 1.9 : undefined}
      lineWidth={1}
      color="var(--pm-grid)"
      style={{ opacity: dots ? 1 : 0.55 }}
    />
  )
}
