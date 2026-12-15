import type { ExploreInterval } from "@/client"
import { ChoiceField } from "../ChoiceField"
import {
  intervalLabel,
  intervalPresets,
  intervalUnits,
  isCalendarUnit,
} from "./interval"

export function IntervalFields({
  interval,
  calendar,
  onChange,
}: {
  interval: ExploreInterval
  calendar: boolean
  onChange: (interval: ExploreInterval) => void
}) {
  const options = Object.entries(intervalUnits)
    .filter(([unit]) => calendar || (unit !== "week" && unit !== "month"))
    .map(([unit, { label }]): [ExploreInterval["unit"], string] => [
      unit as ExploreInterval["unit"],
      label,
    ])

  return (
    <fieldset className="pm-explore-conditions">
      <legend>{calendar ? "Шаг времени" : "Интервал"}</legend>
      <div className="pm-field-pair">
        <label className="pm-field">
          Ширина интервала
          <input
            type="number"
            required
            min={calendar && isCalendarUnit(interval.unit) ? 1 : undefined}
            step={calendar && isCalendarUnit(interval.unit) ? 1 : "any"}
            value={interval.amount || ""}
            onChange={(event) =>
              onChange({
                ...interval,
                amount: Number(event.currentTarget.value),
              })
            }
          />
        </label>
        <ChoiceField
          title="Единица интервала"
          value={interval.unit}
          options={options}
          onChange={(unit) => onChange({ ...interval, unit })}
        />
      </div>
      <div className="pm-inline">
        {intervalPresets.map((preset) => (
          <button
            className="pm-btn pm-ghost"
            key={intervalLabel(preset)}
            type="button"
            aria-pressed={
              interval.amount === preset.amount && interval.unit === preset.unit
            }
            onClick={() => onChange(preset)}
          >
            {intervalLabel(preset)}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
