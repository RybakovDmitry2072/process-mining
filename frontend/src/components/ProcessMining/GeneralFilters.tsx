import { useId, useRef, useState } from "react"
import type { AnalysisFilters } from "@/client"

interface Props {
  filters: AnalysisFilters
  activities: string[]
  apply: (filters: AnalysisFilters) => void
  close: () => void
  title?: string | null
  presets?: boolean
}

export function GeneralFilters({
  filters,
  activities,
  apply,
  close,
  presets = false,
  title = "Фильтры карты и экземпляров",
}: Props) {
  const labelId = useId()
  const [error, setError] = useState("")
  const minDurationInput = useRef<HTMLInputElement>(null)
  const repeatInput = useRef<HTMLInputElement>(null)
  const repeatCountInput = useRef<HTMLInputElement>(null)
  const attribute = filters.case_attribute
  return (
    <form
      className="pm-general-filters"
      aria-label="Общие фильтры"
      onKeyDown={(event) => {
        if (event.key === "Escape") close()
      }}
      onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const value = (name: string) => String(fields.get(name) ?? "")
        const dateFrom = value("date_from")
        const dateTo = value("date_to")
        const minDuration = value("min_duration")
        const maxDuration = value("max_duration")
        const name = value("attribute_name").trim()
        const rawAttribute = value("attribute_value")
        const attributeType = value("attribute_type")
        const repeat = value("repeat")
        if (
          (dateFrom && dateTo && dateFrom > dateTo) ||
          (minDuration &&
            maxDuration &&
            Number(minDuration) > Number(maxDuration))
        ) {
          setError("Нижняя граница выше верхней.")
          return
        }
        if (
          attributeType === "number" &&
          name &&
          (!rawAttribute.trim() || !Number.isFinite(Number(rawAttribute)))
        ) {
          setError("Введите числовое значение атрибута.")
          return
        }
        if (
          attributeType === "boolean" &&
          name &&
          !["true", "false"].includes(rawAttribute.trim())
        ) {
          setError("Введите true или false для логического атрибута.")
          return
        }
        const attributeValue =
          attributeType === "number"
            ? Number(rawAttribute)
            : attributeType === "boolean"
              ? rawAttribute.trim() === "true"
              : rawAttribute

        apply({
          ...(dateFrom && { date_from: dateFrom }),
          ...(dateTo && { date_to: dateTo }),
          ...(value("activity") && { activity: value("activity") }),
          ...(minDuration && {
            min_duration_seconds: Number(minDuration) * 60,
          }),
          ...(maxDuration && {
            max_duration_seconds: Number(maxDuration) * 60,
          }),
          ...(repeat && {
            activity_repetition: {
              activity: repeat,
              min_count: Number(value("repeat_count")) || 1,
            },
          }),
          ...(name && { case_attribute: { name, value: attributeValue } }),
        })
      }}
    >
      {title && <h2>{title}</h2>}
      {presets && (
        <fieldset
          className="pm-inline pm-filter-presets"
          aria-label="Быстрые фильтры"
        >
          <button
            type="button"
            className="pm-btn"
            onClick={() => {
              if (!minDurationInput.current) return
              minDurationInput.current.value = String(48 * 60)
              minDurationInput.current.focus()
            }}
          >
            Долгие экземпляры · от 48 ч
          </button>
          <button
            type="button"
            className="pm-btn"
            onClick={() => {
              if (!repeatCountInput.current) return
              repeatCountInput.current.value = "2"
              repeatInput.current?.focus()
            }}
          >
            Повтор действия
          </button>
        </fieldset>
      )}
      <fieldset>
        <legend>Дата первого события</legend>
        <div className="pm-field-pair">
          <label>
            С
            <input
              type="date"
              name="date_from"
              defaultValue={filters.date_from ?? ""}
            />
          </label>
          <label>
            По
            <input
              type="date"
              name="date_to"
              defaultValue={filters.date_to ?? ""}
            />
          </label>
        </div>
      </fieldset>
      <datalist id={labelId}>
        {activities.map((activity) => (
          <option key={activity} value={activity} />
        ))}
      </datalist>
      <label className="pm-field">
        Действие
        <input
          name="activity"
          list={labelId}
          defaultValue={filters.activity ?? ""}
          placeholder="Любое действие"
        />
      </label>
      <fieldset>
        <legend>Длительность экземпляра, мин</legend>
        <div className="pm-field-pair">
          <label>
            От
            <input
              type="number"
              min={0}
              step="any"
              ref={minDurationInput}
              name="min_duration"
              defaultValue={
                filters.min_duration_seconds != null
                  ? filters.min_duration_seconds / 60
                  : ""
              }
            />
          </label>
          <label>
            До
            <input
              type="number"
              min={0}
              step="any"
              name="max_duration"
              defaultValue={
                filters.max_duration_seconds != null
                  ? filters.max_duration_seconds / 60
                  : ""
              }
            />
          </label>
        </div>
      </fieldset>
      <fieldset>
        <legend>Повторение действия</legend>
        <div className="pm-field-pair">
          <label>
            Действие
            <input
              ref={repeatInput}
              name="repeat"
              list={labelId}
              defaultValue={filters.activity_repetition?.activity ?? ""}
            />
          </label>
          <label>
            Минимум появлений
            <input
              type="number"
              min={1}
              ref={repeatCountInput}
              name="repeat_count"
              defaultValue={filters.activity_repetition?.min_count ?? 2}
            />
          </label>
        </div>
      </fieldset>
      <fieldset>
        <legend>Атрибут экземпляра</legend>
        <div className="pm-field-pair">
          <label>
            Название
            <input name="attribute_name" defaultValue={attribute?.name ?? ""} />
          </label>
          <label>
            Значение
            <input
              name="attribute_value"
              defaultValue={attribute ? String(attribute.value) : ""}
            />
          </label>
        </div>
        <label className="pm-field">
          Тип значения
          <select
            name="attribute_type"
            defaultValue={attribute ? typeof attribute.value : "string"}
          >
            <option value="string">Строка</option>
            <option value="number">Число</option>
            <option value="boolean">Логический</option>
          </select>
        </label>
      </fieldset>
      {error && (
        <p className="pm-inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="pm-inline pm-filter-actions">
        <button type="button" className="pm-btn" onClick={() => apply({})}>
          Сбросить
        </button>
        <button type="submit" className="pm-btn pm-primary">
          Применить фильтры
        </button>
      </div>
    </form>
  )
}
