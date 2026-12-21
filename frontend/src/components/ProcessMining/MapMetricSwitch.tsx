import { FiBarChart2, FiClock } from "react-icons/fi"
import "./mapVisuals.css"

export function MapMetricSwitch({
  time,
  onChange,
  timeLabel,
}: {
  time: boolean
  onChange: (time: boolean) => void
  timeLabel?: string
}) {
  return (
    <fieldset
      className="pm-segment"
      data-time={time}
      aria-label="Показатели переходов"
    >
      <button
        type="button"
        aria-pressed={!time}
        onClick={() => onChange(false)}
      >
        <FiBarChart2 />
        Частота
      </button>
      <button
        type="button"
        aria-label={timeLabel}
        aria-pressed={time}
        onClick={() => onChange(true)}
      >
        <FiClock />
        Время
      </button>
    </fieldset>
  )
}
