import type { ExploreField } from "@/client"
import { ChoiceField } from "../ChoiceField"

export type PeriodInput = { from: string; to: string }

export function ExplorePeriodFields({
  timezone,
  period,
  fields,
  periodField,
  onFieldChange,
  onPeriodChange,
}: {
  timezone: string
  period: PeriodInput
  fields: ExploreField[]
  periodField: string
  onFieldChange: (field: string) => void
  onPeriodChange: (period: PeriodInput) => void
}) {
  return (
    <fieldset className="pm-explore-conditions">
      <legend>Период карточки ({timezone})</legend>
      <ChoiceField
        title="Период по"
        value={periodField}
        options={fields
          .filter(({ kind }) => kind === "datetime")
          .map(({ id, label }) => [id, label])}
        onChange={onFieldChange}
      />
      <div className="pm-field-pair">
        <label className="pm-field">
          С
          <input
            type="datetime-local"
            step={1}
            value={period.from}
            onChange={(event) =>
              onPeriodChange({ ...period, from: event.currentTarget.value })
            }
          />
        </label>
        <label className="pm-field">
          До (не включая)
          <input
            type="datetime-local"
            step={1}
            value={period.to}
            onChange={(event) =>
              onPeriodChange({ ...period, to: event.currentTarget.value })
            }
          />
        </label>
      </div>
    </fieldset>
  )
}
