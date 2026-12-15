import { useRef, useState } from "react"
import type { AnalysisFilters, ExploreField } from "@/client"
import { ChoiceField } from "./ChoiceField"
import { OperationPicker, useOperationOptions } from "./OperationPicker"
import { SearchPicker } from "./SearchPicker"

interface Props {
  logId: string
  filters: AnalysisFilters
  activities: string[]
  apply: (filters: AnalysisFilters) => void
  close: () => void
  title?: string | null
  presets?: boolean
  attributeNames?: string[]
  attributeFields?: ExploreField[]
}

export function GeneralFilters({
  logId,
  filters,
  activities,
  apply,
  close,
  presets = false,
  attributeNames,
  attributeFields,
  title = "Фильтры карты и экземпляров",
}: Props) {
  const options = useOperationOptions(logId, activities)
  const [activity, setActivity] = useState(filters.activity ?? "")
  const [repeat, setRepeat] = useState(
    filters.activity_repetition?.activity ?? "",
  )
  const [error, setError] = useState("")
  const minDurationInput = useRef<HTMLInputElement>(null)
  const repeatInput = useRef<HTMLInputElement>(null)
  const repeatCountInput = useRef<HTMLInputElement>(null)
  const attribute = filters.case_attribute
  const [attributeName, setAttributeName] = useState(attribute?.name ?? "")
  const attributeKind = attributeFields?.find(
    ({ id }) => id === `case.attr.${attributeName}`,
  )?.kind
  const savedType = attribute ? typeof attribute.value : "string"
  const attributeType =
    attributeKind === "number" || attributeKind === "boolean"
      ? attributeKind
      : !attributeKind && attributeName === attribute?.name
        ? savedType
        : "string"
  const attributeOptions = Array.from(
    new Set([
      ...(attributeNames ?? []),
      ...(attribute?.name ? [attribute.name] : []),
    ]),
  )
  return (
    <form
      className="pm-general-filters"
      aria-label="Общие фильтры"
      onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const value = (name: string) => String(fields.get(name) ?? "")
        const dateFrom = value("date_from")
        const dateTo = value("date_to")
        const minDuration = value("min_duration")
        const maxDuration = value("max_duration")
        const name = attributeNames
          ? attributeName
          : value("attribute_name").trim()
        const rawAttribute = value("attribute_value")
        const type = attributeNames ? attributeType : value("attribute_type")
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
          type === "number" &&
          name &&
          (!rawAttribute.trim() || !Number.isFinite(Number(rawAttribute)))
        ) {
          setError("Введите числовое значение атрибута.")
          return
        }
        if (
          type === "boolean" &&
          name &&
          !["true", "false"].includes(rawAttribute.trim())
        ) {
          setError("Введите true или false для логического атрибута.")
          return
        }
        const attributeValue =
          type === "number"
            ? Number(rawAttribute)
            : type === "boolean"
              ? rawAttribute.trim() === "true"
              : rawAttribute

        apply({
          ...(dateFrom && { date_from: dateFrom }),
          ...(dateTo && { date_to: dateTo }),
          ...(activity && { activity }),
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
      <OperationPicker
        label="Действие"
        value={activity}
        options={options}
        allowCustomValue
        placeholder="Любое действие"
        onChange={setActivity}
        onEscape={close}
      />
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
          <OperationPicker
            label="Действие"
            value={repeat}
            options={options}
            allowCustomValue
            inputRef={repeatInput}
            onChange={setRepeat}
            onEscape={close}
          />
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
        {attributeNames ? (
          <div className="pm-field-pair">
            <SearchPicker
              label="Название"
              value={attributeName}
              groups={[{ label: "Атрибуты журнала", items: attributeOptions }]}
              placeholder="Найти атрибут"
              emptyLabel="В журнале нет атрибутов экземпляра"
              required={false}
              clearable
              onChange={setAttributeName}
              onEscape={close}
            />
            {attributeName &&
              (attributeType === "boolean" ? (
                <ChoiceField
                  key={attributeName}
                  title="Значение"
                  name="attribute_value"
                  defaultValue={
                    attributeName === attribute?.name &&
                    typeof attribute.value === "boolean"
                      ? String(attribute.value)
                      : ""
                  }
                  options={[
                    ["true", "Да"],
                    ["false", "Нет"],
                  ]}
                />
              ) : (
                <label key={attributeName}>
                  Значение
                  <input
                    name="attribute_value"
                    type={attributeType === "number" ? "number" : "text"}
                    step={attributeType === "number" ? "any" : undefined}
                    required={attributeType === "number"}
                    defaultValue={
                      attributeName === attribute?.name
                        ? String(attribute.value)
                        : ""
                    }
                  />
                </label>
              ))}
          </div>
        ) : (
          <>
            <div className="pm-field-pair">
              <label>
                Название
                <input name="attribute_name" defaultValue={attributeName} />
              </label>
              <label>
                Значение
                <input
                  name="attribute_value"
                  defaultValue={attribute ? String(attribute.value) : ""}
                />
              </label>
            </div>
            <ChoiceField
              title="Тип значения"
              name="attribute_type"
              defaultValue={savedType}
              options={[
                ["string", "Строка"],
                ["number", "Число"],
                ["boolean", "Логический"],
              ]}
            />
          </>
        )}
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
