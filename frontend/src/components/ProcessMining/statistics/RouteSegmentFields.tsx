import type { RouteSegment } from "@/client"
import { OperationPicker, useOperationOptions } from "../OperationPicker"

export function RouteSegmentFields({
  logId,
  activities,
  segment,
  onChange,
}: {
  logId: string
  activities: string[]
  segment?: RouteSegment | null
  onChange: (segment: RouteSegment) => void
}) {
  const from = segment?.from_activity ?? ""
  const to = segment?.to_activity ?? ""
  const options = useOperationOptions(logId, activities)

  return (
    <fieldset className="pm-explore-conditions">
      <legend>Участок маршрута</legend>
      <div className="pm-field-pair">
        <OperationPicker
          label="От операции"
          value={from}
          options={options}
          onChange={(from_activity) =>
            onChange({ from_activity, to_activity: to })
          }
        />
        <OperationPicker
          label="До операции"
          value={to}
          options={options}
          onChange={(to_activity) =>
            onChange({ from_activity: from, to_activity })
          }
        />
      </div>
      <small>
        В расчёт входит первый начальный шаг и ближайший следующий конечный шаг
        в каждом экземпляре.
      </small>
    </fieldset>
  )
}
