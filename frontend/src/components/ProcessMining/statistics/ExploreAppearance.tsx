import type { BoardExploreWidget, ExploreField } from "@/client"
import { ChoiceField } from "../ChoiceField"
import { durationOptions } from "./ExploreFilters"
import type { DurationUnit } from "./format"

export function ExploreAppearance({
  widget,
  fields,
  onChange,
}: {
  widget: BoardExploreWidget
  fields: ExploreField[]
  onChange: (
    change: Partial<
      Pick<BoardExploreWidget, "duration_unit" | "count_tick_step">
    >,
  ) => void
}) {
  const { group, operation = "count", field } = widget.params
  const durationField = group?.kind === "bins" ? group.field : field
  const usesDuration = fields.some(
    (item) => item.id === durationField && item.duration,
  )
  const countAxis =
    (widget.display === "line" ||
      widget.display === "bar" ||
      widget.display === "histogram") &&
    (operation === "count" ||
      operation === "distinct_cases" ||
      operation === "distinct_routes")

  if (!usesDuration && !countAxis) return null
  return (
    <details className="pm-explore-appearance">
      <summary>Отображение</summary>
      {usesDuration && (
        <ChoiceField<DurationUnit>
          title="Единица длительности"
          value={widget.duration_unit ?? "auto"}
          options={[["auto", "Авто"], ...durationOptions]}
          onChange={(duration_unit) => onChange({ duration_unit })}
        />
      )}
      {countAxis && (
        <label className="pm-field">
          Шаг шкалы Y
          <input
            type="number"
            step={1}
            min={1}
            max={1_000_000_000}
            placeholder="Авто"
            value={widget.count_tick_step ?? ""}
            onChange={(event) => {
              const step = event.currentTarget.valueAsNumber
              onChange({ count_tick_step: Number.isFinite(step) ? step : null })
            }}
          />
        </label>
      )}
    </details>
  )
}
