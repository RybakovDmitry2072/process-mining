import { useEffect, useRef } from "react"

// Move just the action row. The preview table can have hundreds of columns.
export function useImportMotion() {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const card = panel.current
    const footer = card?.querySelector("footer")
    if (!card || !footer) return
    const reduced = matchMedia("(prefers-reduced-motion: reduce)")
    let height = card.offsetHeight
    let movement: Animation | undefined
    const observer = new ResizeObserver(() => {
      const next = card.offsetHeight
      const delta = height - next
      height = next
      if (!delta || reduced.matches) return
      const transform = getComputedStyle(footer).transform
      const current = new DOMMatrixReadOnly(
        transform === "none" ? undefined : transform,
      ).m42
      movement?.cancel()
      const offset = Math.max(-60, Math.min(60, current + delta))
      movement = footer.animate(
        [
          { transform: `translateY(${offset}px)` },
          { transform: "translateY(0)" },
        ],
        { duration: 230, easing: "cubic-bezier(.2,0,0,1)" },
      )
    })
    observer.observe(card)
    return () => {
      observer.disconnect()
      movement?.cancel()
    }
  }, [])
  return panel
}
