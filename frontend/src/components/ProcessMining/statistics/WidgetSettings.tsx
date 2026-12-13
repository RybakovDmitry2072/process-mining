import type { ReactNode } from "react"
import type { CatalogWidget } from "@/client"
import { intervalLabels, metricLabels } from "./catalog"
import type { Widget } from "./state"

type Labels = Record<string, string>

function Choice({
  name,
  title,
  labels,
  values,
  current,
}: {
  name: string
  title: string
  labels: Labels
  values?: string[] | null
  current: string
}) {
  const options = values ?? Object.keys(labels)
  return (
    <label className="pm-field">
      {title}
      <select name={name} defaultValue={current} required>
        {options.map((value) => (
          <option value={value} key={value}>
            {labels[value] ?? value}
          </option>
        ))}
      </select>
    </label>
  )
}

export function WidgetSettings({
  widget,
  catalog,
  save,
  remove,
}: {
  widget: Exclude<Widget, { type: "explore" }>
  catalog: CatalogWidget
  save: (widget: Widget) => void
  remove: () => void
}) {
  const params = catalog.params ?? {}
  function integer(name: string, title: string, value: number) {
    return (
      <label className="pm-field">
        {title}
        <input
          name={name}
          type="number"
          required
          step={1}
          min={params[name]?.minimum ?? 1}
          max={params[name]?.maximum ?? undefined}
          defaultValue={value}
        />
      </label>
    )
  }
  let fields: ReactNode
  switch (widget.type) {
    case "kpi":
      fields = (
        <Choice
          name="metric"
          title="Показатель"
          current={widget.params?.metric ?? "case_count"}
          values={params.metric?.values}
          labels={metricLabels}
        />
      )
      break
    case "case_starts":
      fields = (
        <>
          <Choice
            name="interval"
            title="Группировка"
            current={widget.params?.interval ?? "week"}
            values={params.interval?.values}
            labels={intervalLabels}
          />
          <Choice
            name="display"
            title="Вид графика"
            current={widget.display ?? "line"}
            values={catalog.displays}
            labels={{ line: "Линия", bar: "Столбцы" }}
          />
        </>
      )
      break
    case "case_duration_histogram":
      fields = integer("bins", "Число интервалов", widget.params?.bins ?? 10)
      break
    case "top_variants":
      fields = integer("limit", "Число маршрутов", widget.params?.limit ?? 10)
      break
    case "activity_frequency":
      fields = (
        <>
          <Choice
            name="measure"
            title="Показатель"
            current={widget.params?.measure ?? "event_count"}
            values={params.measure?.values}
            labels={metricLabels}
          />
          {integer("limit", "Число операций", widget.params?.limit ?? 10)}
        </>
      )
      break
    case "case_attribute":
      fields = (
        <Choice
          name="attribute"
          title="Атрибут журнала"
          current={widget.params.attribute}
          values={params.attribute?.values}
          labels={{}}
        />
      )
      break
  }
  return (
    <form
      className="pm-stat-settings"
      onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        switch (widget.type) {
          case "kpi": {
            const metric = fields.get("metric")
            if (
              metric === "case_count" ||
              metric === "event_count" ||
              metric === "variant_count" ||
              metric === "median_duration"
            ) {
              save({ ...widget, params: { metric } })
            }
            break
          }
          case "case_starts": {
            const interval = fields.get("interval")
            const display = fields.get("display")
            if (
              (interval === "day" ||
                interval === "week" ||
                interval === "month") &&
              (display === "line" || display === "bar")
            ) {
              save({ ...widget, params: { interval }, display })
            }
            break
          }
          case "case_duration_histogram":
            save({ ...widget, params: { bins: Number(fields.get("bins")) } })
            break
          case "top_variants":
            save({ ...widget, params: { limit: Number(fields.get("limit")) } })
            break
          case "activity_frequency": {
            const measure = fields.get("measure")
            if (measure === "event_count" || measure === "case_count") {
              save({
                ...widget,
                params: { measure, limit: Number(fields.get("limit")) },
              })
            }
            break
          }
          case "case_attribute": {
            const attribute = fields.get("attribute")
            if (
              typeof attribute === "string" &&
              params.attribute?.values?.includes(attribute)
            ) {
              save({ ...widget, params: { attribute } })
            }
            break
          }
        }
      }}
    >
      {fields}
      <div className="pm-stat-settings-actions">
        <button type="button" className="pm-btn pm-danger" onClick={remove}>
          Удалить карточку
        </button>
        <button type="submit" className="pm-btn pm-primary">
          Применить
        </button>
      </div>
    </form>
  )
}
