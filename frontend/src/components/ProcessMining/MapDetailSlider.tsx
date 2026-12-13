import { useEffect, useRef, useState } from "react"

export function MapDetailSlider({
  label,
  value,
  onCommit,
}: {
  label: string
  value: number
  onCommit: (value: number) => void
}) {
  const slider = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<number>()
  const displayed = preview ?? value

  useEffect(() => {
    const input = slider.current
    if (!input) return

    // Native change commits a drag on release. Input only updates the control.
    const commit = () => {
      onCommit(input.valueAsNumber)
      setPreview(undefined)
    }
    input.addEventListener("change", commit)
    return () => input.removeEventListener("change", commit)
  }, [onCommit])

  return (
    <label className="pm-map-detail-slider">
      <span>{label}</span>
      <input
        ref={slider}
        type="range"
        min={0}
        max={100}
        value={displayed}
        aria-valuetext={`${displayed}%`}
        onInput={(event) => setPreview(event.currentTarget.valueAsNumber)}
        onPointerCancel={() => setPreview(undefined)}
      />
      <span aria-hidden="true">{displayed}%</span>
    </label>
  )
}
