import { useState } from "react"
import type {
  BoardExploreWidget,
  ExploreCatalog,
  ExploreField,
  ExploreFilter,
  ExploreGroup,
  ExploreParams,
} from "@/client"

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
}
const operations = {
  count: "Число наблюдений",
  distinct_cases: "Число уникальных экземпляров",
  sum: "Сумма",
  mean: "Среднее",
  median: "Медиана",
  p90: "90-й перцентиль (P90)",
  case_rate: "Доля экземпляров по условию",
}
const groups = {
  none: "Без группировки",
  category: "По значениям поля",
  time: "По времени",
  bins: "По числовым интервалам",
}
const operators = {
  eq: "Равно",
  neq: "Не равно",
  contains: "Содержит",
  gte: "Не меньше / не раньше",
  lte: "Не больше / не позже",
  missing: "Не указано",
}
const timeFields = {
  cases: "case.start",
  events: "event.time",
  transitions: "transition.time",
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
      return ["none", "category", "time"]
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
        ? "case.duration"
        : {
            cases: "case.route",
            events: "event.activity",
            transitions: "transition.name",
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

function stepLabel(step: ExploreCatalog["intervals"][number]) {
  if (step === "day") return "Сутки"
  if (step === "week") return "Неделя"
  if (step === "month") return "Месяц"
  if (step < 60) return `${step} с`
  if (step < 3600) return `${step / 60} мин`
  return `${step / 3600} ч`
}

function utcInput(value: string | null | undefined) {
  return value ? new Date(value).toISOString().slice(0, 19) : ""
}

function numeric(operation?: ExploreParams["operation"]) {
  return (
    operation === "sum" ||
    operation === "mean" ||
    operation === "median" ||
    operation === "p90"
  )
}

function Select<T extends string>({
  title,
  value,
  options,
  onChange,
}: {
  title: string
  value: T | ""
  options: [T, string][]
  onChange: (value: T) => void
}) {
  return (
    <label className="pm-field">
      {title}
      <select
        value={value}
        required
        onChange={(event) => {
          const option = options.find(
            ([key]) => key === event.currentTarget.value,
          )
          if (option) onChange(option[0])
        }}
      >
        {!value && (
          <option value="" disabled>
            Выберите значение
          </option>
        )}
        {options.map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}

function defaults(field: ExploreField): ExploreFilter {
  return {
    field: field.id,
    operator: field.operators[0],
    value: field.kind === "boolean" ? true : field.kind === "number" ? 0 : "",
  }
}

function Conditions({
  title,
  fields,
  conditions,
  update,
}: {
  title: string
  fields: ExploreField[]
  conditions: ExploreFilter[]
  update: (conditions: ExploreFilter[]) => void
}) {
  return (
    <fieldset className="pm-explore-conditions">
      <legend>{title}</legend>
      {conditions.map((condition, index) => {
        const field = fields.find((spec) => spec.id === condition.field)
        if (!field) return null
        const updateRule = (replacement: ExploreFilter) =>
          update(
            conditions.map((rule, position) =>
              position === index ? replacement : rule,
            ),
          )
        return (
          <div
            className="pm-explore-condition"
            key={`${index}-${condition.field}`}
          >
            <Select
              title="Поле условия"
              value={condition.field}
              options={fields.map(({ id, label }) => [id, label])}
              onChange={(id) => {
                const next = fields.find((item) => item.id === id)
                if (next) updateRule(defaults(next))
              }}
            />
            <Select
              title="Оператор"
              value={condition.operator}
              options={field.operators.map((id) => [id, operators[id]])}
              onChange={(operator) =>
                updateRule({
                  ...condition,
                  operator,
                  value:
                    operator === "missing"
                      ? null
                      : (condition.value ?? defaults(field).value),
                })
              }
            />
            {condition.operator !== "missing" &&
              (field.kind === "boolean" ? (
                <Select
                  title="Значение"
                  value={condition.value === false ? "false" : "true"}
                  options={[
                    ["true", "Да"],
                    ["false", "Нет"],
                  ]}
                  onChange={(value) =>
                    updateRule({ ...condition, value: value === "true" })
                  }
                />
              ) : (
                <label className="pm-field">
                  {field.kind === "datetime" ? "Значение (UTC)" : "Значение"}
                  <input
                    required
                    type={
                      field.kind === "number"
                        ? "number"
                        : field.kind === "datetime"
                          ? "datetime-local"
                          : "text"
                    }
                    step={field.kind === "number" ? "any" : 1}
                    value={
                      field.kind === "datetime"
                        ? utcInput(
                            typeof condition.value === "string"
                              ? condition.value
                              : null,
                          )
                        : String(condition.value ?? "")
                    }
                    onChange={(event) => {
                      const value = event.currentTarget.value
                      updateRule({
                        ...condition,
                        value:
                          field.kind === "number"
                            ? value
                              ? Number(value)
                              : null
                            : field.kind === "datetime" && value
                              ? `${value}Z`
                              : value,
                      })
                    }}
                  />
                </label>
              ))}
            <button
              type="button"
              className="pm-btn pm-ghost"
              onClick={() =>
                update(conditions.filter((_, position) => position !== index))
              }
            >
              Удалить условие
            </button>
          </div>
        )
      })}
      <button
        className="pm-btn"
        type="button"
        disabled={conditions.length >= 16 || !fields.length}
        onClick={() => update([...conditions, defaults(fields[0])])}
      >
        Добавить условие
      </button>
    </fieldset>
  )
}

export function ExploreSettings({
  widget,
  catalog,
  onSave,
  onRemove,
  duplicate,
}: {
  widget: BoardExploreWidget
  catalog: ExploreCatalog
  onSave: (widget: BoardExploreWidget) => void
  onRemove?: () => void
  duplicate?: (widget: BoardExploreWidget) => void
}) {
  const [draft, setDraft] = useState(widget)
  const [error, setError] = useState("")
  const params = draft.params
  const source = params.source ?? "cases"
  const operation = params.operation ?? "count"
  const fields = catalog.fields.filter((field) =>
    field.sources.includes(source),
  )
  const numbers = fields.filter((field) => field.kind === "number")
  const group = params.group
  const kind = group?.kind ?? "none"
  const patch = (change: Partial<ExploreParams>) =>
    setDraft((current) => ({
      ...current,
      params: { ...current.params, ...change },
    }))
  function submit(action: (widget: BoardExploreWidget) => void) {
    if (
      params.from_at &&
      params.to_at &&
      Date.parse(params.from_at) >= Date.parse(params.to_at)
    ) {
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
    action({ ...draft, title: draft.title.trim() })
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
              ...(display === "histogram" && {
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
        ]}
        onChange={(source) => {
          const nextFields = catalog.fields.filter((field) =>
            field.sources.includes(source),
          )
          patch({
            source,
            field: numeric(operation)
              ? nextFields.find((field) => field.kind === "number")?.id
              : null,
            group: grouping(nextFields, kind, source),
            filters: [],
            numerator: [],
          })
        }}
      />
      {draft.display !== "histogram" && (
        <Select
          title="Показатель"
          value={operation}
          options={
            Object.entries(operations) as [keyof typeof operations, string][]
          }
          onChange={(operation) =>
            patch({
              operation,
              field: numeric(operation)
                ? (params.field ?? numbers[0]?.id)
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
          onChange={(next) => patch({ group: grouping(fields, next, source) })}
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
          onChange={(field) => patch({ group: { ...group, field } })}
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
      <fieldset className="pm-explore-conditions">
        <legend>Период карточки (UTC)</legend>
        <div className="pm-field-pair">
          <label className="pm-field">
            С
            <input
              type="datetime-local"
              step={1}
              value={utcInput(params.from_at)}
              onChange={(event) =>
                patch({
                  from_at: event.currentTarget.value
                    ? `${event.currentTarget.value}Z`
                    : null,
                })
              }
            />
          </label>
          <label className="pm-field">
            До
            <input
              type="datetime-local"
              step={1}
              value={utcInput(params.to_at)}
              onChange={(event) =>
                patch({
                  to_at: event.currentTarget.value
                    ? `${event.currentTarget.value}Z`
                    : null,
                })
              }
            />
          </label>
        </div>
      </fieldset>
      <Conditions
        title="Фильтры карточки"
        fields={fields}
        conditions={params.filters ?? []}
        update={(filters) => patch({ filters })}
      />
      {operation === "case_rate" && (
        <Conditions
          title="Условия числителя"
          fields={fields}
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
            onClick={() => submit(duplicate)}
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
      return exploreDraft("histogram", catalog)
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
