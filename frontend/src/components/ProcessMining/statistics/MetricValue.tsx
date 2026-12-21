import { useLayoutEffect, useRef, useState } from "react"

export function MetricValue({
  value,
  format,
  description,
}: {
  value: number | null
  format: (value: number) => string
  description?: string
}) {
  const [shown, setShown] = useState(value)
  const current = useRef(value)
  useLayoutEffect(() => {
    const start = current.current
    if (start === value) return
    const media = matchMedia("(prefers-reduced-motion: reduce)")
    if (media.matches || value == null || start == null) {
      current.current = value
      setShown(value)
      return
    }
    const since = performance.now()
    const integral = Number.isInteger(start) && Number.isInteger(value)
    let id: number
    function tick(now: number) {
      if (value == null || start == null) return
      const t = media.matches
        ? 1
        : Math.max(0, Math.min(1, (now - since) / 235))
      const next = value + (start - value) * (1 - t) ** 3
      current.current = integral ? Math.round(next) : next
      setShown(current.current)
      if (t < 1) id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [value])

  const label = value == null ? "—" : format(value)
  const text = shown == null ? "—" : format(shown)
  const characters = Math.max(label.length, text.length)
  return (
    <div className="pm-stat-kpi">
      <strong
        title={label}
        style={{
          fontSize: `min(var(--metric-size), ${135 / characters}cqw)`,
        }}
      >
        {text}
      </strong>
      {description && <small title={description}>{description}</small>}
    </div>
  )
}
