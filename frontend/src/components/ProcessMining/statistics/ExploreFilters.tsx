import { type ReactNode, useState } from "react"
import { FiPlus } from "react-icons/fi"
import type { ExploreField, ExploreFilter } from "@/client"
import { ChoiceField } from "../ChoiceField"
import {
  ConditionValuePicker,
  conditionValueList,
} from "./ConditionValuePicker"
import {
  automaticDurationUnit,
  durationUnits,
  type FixedDurationUnit,
} from "./format"

const operators = {
  eq: "Равно",
  neq: "Не равно",
  contains: "Содержит",
  in: "Одно из",
  gte: "Не меньше / не раньше",
  lte: "Не больше / не позже",
  missing: "Не указано",
}
function utcInput(value: string | null | undefined) {
  return value ? new Date(value).toISOString().slice(0, 19) : ""
}

function defaults(field: ExploreField): ExploreFilter {
  return {
    field: field.id,
    operator: field.operators[0],
    value: field.kind === "boolean" ? true : field.kind === "number" ? 0 : "",
  }
}

export const durationOptions = Object.entries(durationUnits).map(
  ([id, { label }]): [FixedDurationUnit, string] => [
    id as FixedDurationUnit,
    label,
  ],
)

function DurationCondition({
  value,
  update,
}: {
  value: ExploreFilter["value"]
  update: (value: number | null) => void
}) {
  const [unit, setUnit] = useState<FixedDurationUnit>(() =>
    automaticDurationUnit(typeof value === "number" ? value : 0),
  )

  return (
    <div className="pm-field-pair">
      <label className="pm-field">
        Значение
        <input
          type="number"
          step="any"
          required
          value={
            typeof value === "number" ? value / durationUnits[unit].seconds : ""
          }
          onChange={(event) => {
            const amount = event.currentTarget.valueAsNumber
            update(
              Number.isFinite(amount)
                ? amount * durationUnits[unit].seconds
                : null,
            )
          }}
        />
      </label>
      <ChoiceField
        title="Единица значения"
        value={unit}
        options={durationOptions}
        onChange={setUnit}
      />
    </div>
  )
}

export function Conditions({
  title,
  fields,
  logId,
  operations,
  children,
  conditions,
  update,
}: {
  title: string
  children?: ReactNode
  fields: ExploreField[]
  logId: string
  operations: { route: string[]; other: string[] }
  conditions: ExploreFilter[]
  update: (conditions: ExploreFilter[]) => void
}) {
  return (
    <fieldset className="pm-explore-conditions">
      <legend>{title}</legend>
      {children}
      {conditions.map((condition, index) => {
        const field = fields.find((spec) => spec.id === condition.field)
        if (!field) return null
        const valueList = conditionValueList(field.id, condition.operator)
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
            <ChoiceField
              title="Поле условия"
              value={condition.field}
              options={fields.map(({ id, label }) => [id, label])}
              onChange={(id) => {
                const next = fields.find((item) => item.id === id)
                if (next) updateRule(defaults(next))
              }}
            />
            <ChoiceField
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
                      : operator === "in"
                        ? [
                            typeof condition.value === "string"
                              ? condition.value
                              : "",
                          ]
                        : Array.isArray(condition.value)
                          ? condition.value[0]
                          : (condition.value ?? defaults(field).value),
                })
              }
            />
            {condition.operator !== "missing" &&
              (valueList ? (
                <ConditionValuePicker
                  key={condition.operator}
                  logId={logId}
                  kind={valueList}
                  operations={operations}
                  condition={condition}
                  update={(value) => updateRule({ ...condition, value })}
                />
              ) : condition.operator === "in" ? (
                <label className="pm-field">
                  Значения (по одному на строку)
                  <textarea
                    required
                    rows={2}
                    value={
                      Array.isArray(condition.value)
                        ? condition.value.join("\n")
                        : ""
                    }
                    onChange={(event) =>
                      updateRule({
                        ...condition,
                        value: event.currentTarget.value.split("\n"),
                      })
                    }
                  />
                </label>
              ) : field.kind === "boolean" ? (
                <ChoiceField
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
              ) : field.duration ? (
                <DurationCondition
                  value={condition.value}
                  update={(value) => updateRule({ ...condition, value })}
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
        <FiPlus /> Добавить условие
      </button>
    </fieldset>
  )
}
