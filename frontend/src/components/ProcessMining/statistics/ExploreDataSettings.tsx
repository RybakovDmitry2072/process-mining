import type { ExploreCatalog, ExploreField, ExploreParams } from "@/client"
import { ChoiceField } from "../ChoiceField"
import { exploreOperations } from "./catalog"
import { changeSource, numeric, sources } from "./exploreCard"
import { RouteSegmentFields } from "./RouteSegmentFields"

export function ExploreDataSettings({
  logId,
  params,
  catalog,
  fields,
  activities,
  patch,
}: {
  logId: string
  params: ExploreParams
  catalog: ExploreCatalog
  fields: ExploreField[]
  activities: string[]
  patch: (change: Partial<ExploreParams>) => void
}) {
  type Source = NonNullable<ExploreParams["source"]>
  const source = params.source ?? "cases"
  const operation = params.operation ?? "count"
  const numbers = fields.filter(({ kind }) => kind === "number")
  const defaultMeasure =
    source === "segments" ? "segment.duration" : numbers[0]?.id
  const sourceOptions = (Object.entries(sources) as [Source, string][]).filter(
    ([id]) =>
      id !== "segments" ||
      catalog.fields.some((field) => field.id === "segment.duration"),
  )

  return (
    <fieldset className="pm-explore-conditions">
      <legend>Данные</legend>
      <ChoiceField
        title="Уровень данных"
        value={source}
        options={sourceOptions}
        onChange={(source) =>
          patch(changeSource(params, source, catalog.fields))
        }
      />
      {source === "segments" && (
        <RouteSegmentFields
          logId={logId}
          activities={activities}
          segment={params.route_segment}
          onChange={(route_segment) => patch({ route_segment })}
        />
      )}
      {params.group?.kind === "bins" ? (
        <small>Показатель · Число записей в каждом интервале</small>
      ) : (
        <ChoiceField
          title="Показатель"
          value={operation}
          options={
            Object.entries(exploreOperations) as [
              keyof typeof exploreOperations,
              string,
            ][]
          }
          onChange={(operation) =>
            patch({
              operation,
              field: numeric(operation)
                ? (params.field ?? defaultMeasure)
                : null,
              numerator: operation === "case_rate" ? params.numerator : [],
            })
          }
        />
      )}
      {numeric(operation) && (
        <ChoiceField
          title="Числовое поле"
          value={params.field ?? ""}
          options={numbers.map(({ id, label }) => [id, label])}
          onChange={(field) => patch({ field })}
        />
      )}
    </fieldset>
  )
}
