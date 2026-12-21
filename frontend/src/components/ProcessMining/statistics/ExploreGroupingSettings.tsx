import type {
  BoardExploreWidget,
  ExploreField,
  ExploreGroup,
  ExploreParams,
} from "@/client"
import { ChoiceField } from "../ChoiceField"
import { groupFields, grouping, groupModes, groups } from "./exploreCard"
import { IntervalFields } from "./IntervalFields"
import { groupInterval, withGroupInterval } from "./interval"

function HistogramSettings({
  group,
  duration,
  onChange,
}: {
  group: ExploreGroup
  duration: boolean
  onChange: (group: ExploreGroup) => void
}) {
  const width = groupInterval(group)
  return (
    <>
      {duration && (
        <ChoiceField
          title="Разбиение гистограммы"
          value={width ? "width" : "count"}
          options={[
            ["count", "По числу интервалов"],
            ["width", "По ширине интервала"],
          ]}
          onChange={(mode) =>
            onChange(
              withGroupInterval(
                group,
                mode === "width" ? { amount: 15, unit: "minute" } : null,
              ),
            )
          }
        />
      )}
      {duration && width ? (
        <IntervalFields
          interval={width}
          calendar={false}
          onChange={(value) => onChange(withGroupInterval(group, value))}
        />
      ) : (
        <label className="pm-field">
          Число интервалов
          <input
            type="number"
            step={1}
            min={1}
            max={50}
            required
            value={group.bins ?? 10}
            onChange={(event) =>
              onChange({
                ...group,
                bins: event.currentTarget.valueAsNumber || undefined,
              })
            }
          />
        </label>
      )}
    </>
  )
}

function CategorySettings({
  params,
  patch,
}: {
  params: ExploreParams
  patch: (change: Partial<ExploreParams>) => void
}) {
  return (
    <div className="pm-field-pair">
      <label className="pm-field">
        Число категорий
        <input
          type="number"
          step={1}
          min={1}
          max={100}
          required
          value={params.limit ?? 20}
          onChange={(event) =>
            patch({ limit: event.currentTarget.valueAsNumber || undefined })
          }
        />
      </label>
      <ChoiceField
        title="Сортировка"
        value={params.sort ?? "desc"}
        options={[
          ["desc", "По убыванию"],
          ["asc", "По возрастанию"],
          ["label", "По названию"],
        ]}
        onChange={(sort) => patch({ sort })}
      />
    </div>
  )
}

export function ExploreGroupingSettings({
  display,
  params,
  fields,
  onGroupChange,
  patch,
}: {
  display: BoardExploreWidget["display"]
  params: ExploreParams
  fields: ExploreField[]
  onGroupChange: (group: ExploreGroup | null) => void
  patch: (change: Partial<ExploreParams>) => void
}) {
  const group = params.group
  const kind = group?.kind ?? "none"
  const modes = groupModes(display)
  if (modes.length === 1 && modes[0] === "none") return null
  const interval = group && groupInterval(group)
  const setGroup = (group: ExploreGroup) => patch({ group })

  return (
    <fieldset className="pm-explore-conditions">
      <legend>Группировка и интервалы</legend>
      {modes.length > 1 && (
        <ChoiceField
          title="Группировка"
          value={kind}
          options={modes.map((mode) => [mode, groups[mode]])}
          onChange={(mode) =>
            onGroupChange(grouping(fields, mode, params.source ?? "cases"))
          }
        />
      )}
      {group && (
        <ChoiceField
          title="Поле группировки"
          value={group.field}
          options={groupFields(fields, kind).map(({ id, label }) => [
            id,
            label,
          ])}
          onChange={(field) => {
            const next = { ...group, field }
            setGroup(
              group.kind === "bins" &&
                !fields.find((item) => item.id === field)?.duration
                ? withGroupInterval(next, null)
                : next,
            )
          }}
        />
      )}
      {group?.kind === "time" && interval && (
        <IntervalFields
          interval={interval}
          calendar
          onChange={(value) => setGroup(withGroupInterval(group, value))}
        />
      )}
      {group?.kind === "bins" && (
        <HistogramSettings
          group={group}
          duration={fields.some(
            ({ id, duration }) => id === group.field && duration,
          )}
          onChange={setGroup}
        />
      )}
      {group?.kind === "category" && (
        <CategorySettings params={params} patch={patch} />
      )}
    </fieldset>
  )
}
