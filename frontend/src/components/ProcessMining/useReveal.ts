import { useEffect, useRef } from "react"

// Leave content visible until the observer confirms it starts below the fold.
export function useReveal() {
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    const node = section.current
    if (!node || !("IntersectionObserver" in window)) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting || entry.boundingClientRect.top < 0) {
          node.removeAttribute("data-waiting")
          observer.disconnect()
        } else {
          node.setAttribute("data-waiting", "")
        }
      },
      { rootMargin: "0px 0px 24px" },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return section
}
