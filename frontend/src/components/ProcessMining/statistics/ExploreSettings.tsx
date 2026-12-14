import { useState } from "react"
import type {
  BoardExploreWidget,
  ExploreCatalog,
  ExploreField,
  ExploreFilter,
  ExploreGroup,
  ExploreParams,
} from "@/client"
import { exploreOperations, widgetTitle } from "./catalog"
import { Conditions, durationOptions, Select } from "./ExploreFilters"
import {
  automaticDurationUnit,
  type DurationUnit,
  dateInputFormatter,
  dateInputToInstant,
  durationUnits,
  type FixedDurationUnit,
  localDateInput,
  stepLabel,
} from "./format"
import { RouteSegmentFields } from "./RouteSegmentFields"
import type { Widget } from "./state"

export const displayLabels = {
  number: "Показатель",
  line: "Линейная диаграмма",
  bar: "Вертикальные столбцы",
  horizontal_bar: "Горизонтальные столбцы",
  histogram: "Гистограмма",
  table: "Таблица",
}

const sources = {
  cases: "Экземпляры",
  events: "События",
  transitions: "Переходы",
  segments: "Участок маршрута",
}
const groups = {
  none: "Без группировки",
  category: "По значениям поля",
  time: "По времени",
  bins: "По числовым интервалам",
}
const timeFields = {
  cases: "case.start",
  events: "event.time",
  transitions: "transition.time",
  segments: "segment.start",
}
type Display = BoardExploreWidget["display"]
type GroupKind = keyof typeof groups

function groupModes(display: Display): GroupKind[] {
  switch (display) {
    case "number":
      return ["none"]
    case "line":
      return ["time"]
    case "histogram":
      return ["bins"]
    case "table":
      return ["none", "category", "time", "bins"]
    default:
      return ["category", "time"]
  }
}

function groupFields(fields: ExploreField[], kind: GroupKind) {
  return fields.filter((field) => {
    if (kind === "time") return field.kind === "datetime"
    if (kind === "bins") return field.kind === "number"
    return field.kind !== "datetime" && field.kind !== "activity_list"
  })
}

function grouping(
  fields: ExploreField[],
  kind: GroupKind,
  source: NonNullable<ExploreParams["source"]>,
): ExploreGroup | null {
  if (kind === "none") return null
  const allowed = groupFields(fields, kind)
  const preferred =
    kind === "time"
      ? timeFields[source]
      : kind === "bins"
        ? source === "segments"
          ? "segment.duration"
          : "case.duration"
        : {
            cases: "case.route",
            events: "event.activity",
            transitions: "transition.name",
            segments: "case.route",
          }[source]
  const field = allowed.find((field) => field.id === preferred) ?? allowed[0]
  if (!field) return null
  return { kind, field: field.id, ...(kind === "time" ? { step: "day" } : {}) }
}

export function exploreDraft(
  display: Display,
  catalog: ExploreCatalog,
): BoardExploreWidget {
  return {
    id: crypto.randomUUID(),
    type: "explore",
    title: displayLabels[display],
    display,
    layout: { x: 0, y: 0, width: 448, height: 306 },
    params: {
      source: "cases",
      operation: "count",
      group: grouping(
        catalog.fields.filter((field) => field.sources.includes("cases")),
        groupModes(display)[0],
        "cases",
      ),
    },
  }
}

function numeric(operation?: ExploreParams["operation"]) {
  return (
    operation === "sum" ||
    operation === "mean" ||
    operation === "median" ||
    operation === "p90"
  )
}

export function ExploreSettings({
  logId,
  widget,
  catalog,
  timezone,
  activities,
  onSave,
  onRemove,
  duplicate,
}: {
  logId: string
  widget: BoardExploreWidget
  catalog: ExploreCatalog
  timezone: string
  activities: string[]
  onSave: (widget: BoardExploreWidget) => void
  onRemove?: () => void
  duplicate?: (widget: BoardExploreWidget) => void
}) {
  const [draft, setDraft] = useState(widget)
  const [error, setError] = useState("")
  const periodFormatter = dateInputFormatter(timezone)
  const [period, setPeriod] = useState(() => ({
    from: localDateInput(periodFormatter, widget.params.from_at),
    to: localDateInput(periodFormatter, widget.params.to_at),
  }))
  const [widthUnit, setWidthUnit] = useState<FixedDurationUnit>(() =>
    automaticDurationUnit(widget.params.group?.bin_width_seconds ?? 60),
  )
  const params = draft.params
  const source = params.source ?? "cases"
  const operation = params.operation ?? "count"
  const segment = params.route_segment
  const hasSegments = catalog.fields.some(
    (field) => field.id === "segment.duration",
  )
  const fields = catalog.fields.filter((field) =>
    field.sources.includes(source),
  )
  const numbers = fields.filter((field) => field.kind === "number")
  const defaultMeasure =
    source === "segments" ? "segment.duration" : numbers[0]?.id
  const group = params.group
  const kind = group?.kind ?? "none"
  const groupField = fields.find((field) => field.id === group?.field)
  const usesDuration =
    (group?.kind === "bins" && groupField?.duration) ||
    numbers.some((field) => field.id === params.field && field.duration)
  const periodField =
    group?.kind === "time"
      ? groupField
      : fields.find((field) => field.id === timeFields[source])
  const countAxis =
    (draft.display === "line" ||
      draft.display === "bar" ||
      draft.display === "histogram") &&
    (operation === "count" ||
      operation === "distinct_cases" ||
      operation === "distinct_routes")
  const patch = (change: Partial<ExploreParams>) =>
    setDraft((current) => ({
      ...current,
      params: { ...current.params, ...change },
    }))
  function submit(action: (widget: BoardExploreWidget) => void) {
    if (
      source === "segments" &&
      (!segment?.from_activity || !segment.to_activity)
    ) {
      setError("Выбери начальную и конечную операции участка.")
      return
    }
    const from = dateInputToInstant(
      periodFormatter,
      period.from,
      params.from_at,
    )
    const to = dateInputToInstant(periodFormatter, period.to, params.to_at)
    if (from === undefined || to === undefined) {
      setError(
        "Это местное время отсутствует из-за перевода часов. Выбери другое время.",
      )
      return
    }
    if (from && to && Date.parse(from) >= Date.parse(to)) {
      setError("Конец периода должен быть позже начала.")
      return
    }
    if (operation === "case_rate" && !params.numerator?.length) {
      setError("Добавь условие числителя для доли экземпляров.")
      return
    }
    if (!draft.title?.trim()) {
      setError("Введите название карточки.")
      return
    }
    const width = group?.bin_width_seconds
    if (
      width != null &&
      (!Number.isInteger(width) || width < 1 || width > 3_153_600_000)
    ) {
      setError(
        "Ширина интервала должна составлять целое число секунд от 1 до 3 153 600 000.",
      )
      return
    }
    const clean = (conditions: ExploreFilter[] = []) =>
      conditions.map((condition) =>
        Array.isArray(condition.value)
          ? {
              ...condition,
              value: condition.value
                .map((value) => value.trim())
                .filter(Boolean),
            }
          : condition,
      )
    const filters = clean(params.filters)
    const numerator = clean(params.numerator)
    if (
      [...filters, ...numerator].some(
        ({ value }) =>
          Array.isArray(value) && (value.length < 1 || value.length > 50),
      )
    ) {
      setError("Для условия «Одно из» укажи от 1 до 50 значений.")
      return
    }
    action({
      ...draft,
      title: draft.title.trim(),
      params: { ...params, from_at: from, to_at: to, filters, numerator },
    })
  }

  return (
    <form
      className="pm-stat-settings pm-explore-settings"
      onSubmit={(event) => {
        event.preventDefault()
        submit(onSave)
      }}
    >
      <label className="pm-field">
        Название карточки
        <input
          required
          maxLength={120}
          value={draft.title ?? ""}
          onChange={(event) =>
            setDraft({ ...draft, title: event.currentTarget.value })
          }
        />
      </label>
      <Select
        title="Вид графика"
        value={draft.display}
        options={catalog.displays.map((display) => [
          display,
          displayLabels[display],
        ])}
        onChange={(display) => {
          const modes = groupModes(display)
          const nextGroup = modes.includes(kind)
            ? group
            : grouping(fields, modes[0], source)
          setDraft({
            ...draft,
            display,
            params: {
              ...params,
              group: nextGroup,
              ...(nextGroup?.kind === "bins" && {
                operation: "count",
                field: null,
                numerator: [],
              }),
            },
          })
        }}
      />
      <Select
        title="Уровень данных"
        value={source}
        options={[
          ["cases", sources.cases],
          ["events", sources.events],
          ["transitions", sources.transitions],
          ...(hasSegments
            ? [["segments", sources.segments] as ["segments", string]]
            : []),
        ]}
        onChange={(source) => {
          const nextFields = catalog.fields.filter((field) =>
            field.sources.includes(source),
          )
          const available = new Set(nextFields.map((field) => field.id))
          const nextGroup = grouping(nextFields, kind, source)
          patch({
            source,
            route_segment: source === "segments" ? segment : null,
            field: numeric(operation)
              ? source === "segments"
                ? "segment.duration"
                : (nextFields.find(
                    (field) =>
                      field.kind === "number" && field.id === params.field,
                  )?.id ??
                  nextFields.find((field) => field.kind === "number")?.id)
              : null,
            group:
              nextGroup?.kind === "time" && group?.step != null
                ? { ...nextGroup, step: group.step }
                : nextGroup,
            filters: params.filters?.filter((rule) =>
              available.has(rule.field),
            ),
            numerator: params.numerator?.filter((rule) =>
              available.has(rule.field),
            ),
          })
        }}
      />
      {source === "segments" && (
        <RouteSegmentFields
          logId={logId}
          activities={activities}
          segment={segment}
          onChange={(route_segment) => patch({ route_segment })}
        />
      )}
      {group?.kind !== "bins" && (
        <Select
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
        <Select
          title="Числовое поле"
          value={params.field ?? ""}
          options={numbers.map(({ id, label }) => [id, label])}
          onChange={(field) => patch({ field })}
        />
      )}
      {groupModes(draft.display).length > 1 && (
        <Select
          title="Группировка"
          value={kind}
          options={groupModes(draft.display).map((id) => [id, groups[id]])}
          onChange={(next) =>
            patch({
              group: grouping(fields, next, source),
              ...(next === "bins" && {
                operation: "count",
                field: null,
                numerator: [],
              }),
            })
          }
        />
      )}
      {group && (
        <Select
          title="Поле группировки"
          value={group.field}
          options={groupFields(fields, kind).map(({ id, label }) => [
            id,
            label,
          ])}
          onChange={(field) =>
            patch({
              group: {
                ...group,
                field,
                ...(group.kind === "bins" && { bin_width_seconds: null }),
              },
            })
          }
        />
      )}
      {group?.kind === "time" && (
        <Select
          title="Шаг времени"
          value={String(group.step ?? "day")}
          options={catalog.intervals.map((step) => [
            String(step),
            stepLabel(step),
          ])}
          onChange={(value) =>
            patch({
              group: {
                ...group,
                step:
                  catalog.intervals.find((step) => String(step) === value) ??
                  "day",
              },
            })
          }
        />
      )}
      {group?.kind === "bins" && (
        <>
          {groupField?.duration && (
            <Select
              title="Разбиение гистограммы"
              value={group.bin_width_seconds == null ? "count" : "width"}
              options={[
                ["count", "По числу интервалов"],
                ["width", "По ширине интервала"],
              ]}
              onChange={(mode) =>
                patch({
                  group: {
                    ...group,
                    bin_width_seconds:
                      mode === "width"
                        ? 15 * durationUnits[widthUnit].seconds
                        : null,
                  },
                })
              }
            />
          )}
          {group.bin_width_seconds == null ? (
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
                  patch({
                    group: {
                      ...group,
                      bins: event.currentTarget.valueAsNumber || undefined,
                    },
                  })
                }
              />
            </label>
          ) : (
            <div className="pm-field-pair">
              <label className="pm-field">
                Ширина интервала
                <input
                  type="number"
                  step="any"
                  min={1 / durationUnits[widthUnit].seconds}
                  required
                  value={
                    group.bin_width_seconds
                      ? group.bin_width_seconds /
                        durationUnits[widthUnit].seconds
                      : ""
                  }
                  onChange={(event) => {
                    const seconds =
                      Number(event.currentTarget.value) *
                      durationUnits[widthUnit].seconds
                    const rounded = Math.round(seconds)
                    patch({
                      group: {
                        ...group,
                        bin_width_seconds:
                          Math.abs(rounded - seconds) < 1e-8
                            ? rounded
                            : seconds,
                      },
                    })
                  }}
                />
              </label>
              <Select
                title="Единица ширины"
                value={widthUnit}
                options={durationOptions}
                onChange={setWidthUnit}
              />
            </div>
          )}
        </>
      )}
      {group?.kind === "category" && (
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
          <Select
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
      )}
      {usesDuration && (
        <Select
          title="Единица длительности"
          value={draft.duration_unit ?? "auto"}
          options={[
            ["auto", "Авто"],
            ...Object.entries(durationUnits).map(
              ([id, { label }]): [DurationUnit, string] => [
                id as FixedDurationUnit,
                label,
              ],
            ),
          ]}
          onChange={(unit) =>
            setDraft((current) => ({ ...current, duration_unit: unit }))
          }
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
            value={draft.count_tick_step ?? ""}
            onChange={(event) => {
              const step = event.currentTarget.valueAsNumber
              setDraft((current) => ({
                ...current,
                count_tick_step: Number.isFinite(step) ? step : null,
              }))
            }}
          />
        </label>
      )}
      <Conditions
        title="Фильтры карточки"
        fields={fields}
        activities={activities}
        conditions={params.filters ?? []}
        update={(filters) => patch({ filters })}
      >
        <fieldset className="pm-explore-conditions">
          <legend>Период карточки ({timezone})</legend>
          {periodField && <small>{periodField.label}</small>}
          <div className="pm-field-pair">
            <label className="pm-field">
              С
              <input
                type="datetime-local"
                step={1}
                value={period.from}
                onChange={(event) =>
                  setPeriod({ ...period, from: event.currentTarget.value })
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
                  setPeriod({ ...period, to: event.currentTarget.value })
                }
              />
            </label>
          </div>
        </fieldset>
      </Conditions>
      {operation === "case_rate" && (
        <Conditions
          title="Условия числителя"
          fields={fields}
          activities={activities}
          conditions={params.numerator ?? []}
          update={(numerator) => patch({ numerator })}
        />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="pm-stat-settings-actions">
        {onRemove && (
          <button type="button" className="pm-btn pm-danger" onClick={onRemove}>
            Удалить карточку
          </button>
        )}
        {duplicate && (
          <button
            type="button"
            className="pm-btn"
            onClick={(event) => {
              if (event.currentTarget.form?.reportValidity()) submit(duplicate)
            }}
          >
            Дублировать
          </button>
        )}
        <button type="submit" className="pm-btn pm-primary">
          {onRemove ? "Применить" : "Построить"}
        </button>
      </div>
    </form>
  )
}

export function exploreTemplate(
  type: import("@/client").CatalogWidget["type"],
  catalog: ExploreCatalog,
) {
  switch (type) {
    case "kpi":
      return exploreDraft("number", catalog)
    case "case_starts": {
      const chart = exploreDraft("line", catalog)
      return {
        ...chart,
        title: "Динамика запусков",
        params: {
          ...chart.params,
          group: { kind: "time", field: "case.start", step: "week" },
        },
      } satisfies BoardExploreWidget
    }
    case "case_duration_histogram":
      return {
        ...exploreDraft("histogram", catalog),
        title: "Распределение длительности",
      } satisfies BoardExploreWidget
    case "activity_frequency": {
      const chart = exploreDraft("horizontal_bar", catalog)
      return {
        ...chart,
        title: "Частота операций",
        params: {
          source: "events",
          operation: "count",
          group: { kind: "category", field: "event.activity" },
        },
      } satisfies BoardExploreWidget
    }
    case "top_variants":
      return {
        ...exploreDraft("horizontal_bar", catalog),
        title: "Топ маршрутов",
      }
    case "case_attribute": {
      const field = catalog.fields.find(
        (item) => item.id.startsWith("case.attr.") && item.kind !== "datetime",
      )
      if (!field) return
      return {
        ...exploreDraft("horizontal_bar", catalog),
        title: "Разрез по атрибуту",
        params: {
          source: "cases",
          operation: "count",
          group: { kind: "category", field: field.id },
        },
      } satisfies BoardExploreWidget
    }
  }
}

export function eventDynamicsTemplate(
  catalog: ExploreCatalog,
): BoardExploreWidget {
  return {
    ...exploreDraft("line", catalog),
    title: "Динамика событий",
    params: {
      source: "events",
      operation: "count",
      group: {
        kind: "time",
        field: "event.time",
        step: catalog.intervals.includes(3600) ? 3600 : "day",
      },
    },
  }
}

export function routeSegmentTemplate(
  catalog: ExploreCatalog,
): BoardExploreWidget {
  return {
    ...exploreDraft("histogram", catalog),
    title: "Участок маршрута",
    params: {
      source: "segments",
      operation: "count",
      group: { kind: "bins", field: "segment.duration" },
    },
  }
}

export function asExploreWidget(
  widget: Widget,
  catalog: ExploreCatalog,
): BoardExploreWidget | undefined {
  if (widget.type === "explore") return widget
  const template = exploreTemplate(widget.type, catalog)
  if (!template) return undefined

  const card = {
    ...template,
    id: widget.id,
    title: widgetTitle(widget),
    layout: widget.layout,
  }
  switch (widget.type) {
    case "kpi":
      switch (widget.params?.metric) {
        case "event_count":
          return { ...card, params: { source: "events", operation: "count" } }
        case "variant_count":
          return {
            ...card,
            params: { source: "cases", operation: "distinct_routes" },
          }
        case "median_duration":
          return {
            ...card,
            params: {
              source: "cases",
              operation: "median",
              field: "case.duration",
            },
          }
        default:
          return card
      }
    case "case_starts":
      return {
        ...card,
        display: widget.display ?? "line",
        params: {
          ...card.params,
          group: {
            kind: "time",
            field: "case.start",
            step: widget.params?.interval ?? "week",
          },
        },
      }
    case "case_duration_histogram":
      return {
        ...card,
        params: {
          ...card.params,
          group: {
            kind: "bins",
            field: "case.duration",
            bins: widget.params?.bins ?? 10,
          },
        },
      }
    case "activity_frequency":
      return {
        ...card,
        params: {
          ...card.params,
          operation:
            widget.params?.measure === "case_count"
              ? "distinct_cases"
              : "count",
          limit: widget.params?.limit ?? 10,
        },
      }
    case "top_variants":
      return {
        ...card,
        params: { ...card.params, limit: widget.params?.limit ?? 10 },
      }
    case "case_attribute": {
      const field = `case.attr.${widget.params.attribute}`
      if (
        !catalog.fields.some(
          (item) => item.id === field && item.kind !== "datetime",
        )
      )
        return undefined
      return {
        ...card,
        params: {
          ...card.params,
          limit: 100,
          group: { kind: "category", field },
        },
      }
    }
  }
}
