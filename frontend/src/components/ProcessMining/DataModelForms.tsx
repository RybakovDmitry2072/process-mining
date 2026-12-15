import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useFieldArray, useForm } from "react-hook-form"
import { FiArrowDown, FiArrowUp, FiPlus, FiTrash2 } from "react-icons/fi"
import {
  type ColumnDefinition,
  type ColumnUpdate,
  DataModelsService,
  type TableDetails,
} from "@/client"
import { ChoiceField } from "./ChoiceField"
import { Problem } from "./Shared"

export function ModelNameForm({
  initialName,
  submitLabel,
  pending,
  error,
  fallback,
  onSubmit,
  onCancel,
}: {
  initialName: string
  submitLabel: string
  pending: boolean
  error: unknown
  fallback: string
  onSubmit: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initialName)
  return (
    <form
      className="pm-data-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (name.trim()) onSubmit(name.trim())
      }}
    >
      <label className="pm-data-field">
        Название модели
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={120}
        />
      </label>
      {!!error && <Problem error={error} fallback={fallback} />}
      <div className="pm-inline">
        <button
          type="button"
          className="pm-btn"
          onClick={onCancel}
          disabled={pending}
        >
          Отмена
        </button>
        <button
          className="pm-btn pm-primary"
          type="submit"
          disabled={pending || !name.trim()}
        >
          {pending ? "Сохранение…" : submitLabel}
        </button>
      </div>
    </form>
  )
}

const dataTypes: [ColumnDefinition["data_type"], string][] = [
  ["string", "Строка"],
  ["integer", "Целое число"],
  ["number", "Число"],
  ["boolean", "Логический"],
  ["date", "Дата"],
  ["datetime", "Дата и время"],
]

function blankColumn(): ColumnUpdate {
  return { name: "", data_type: "string", nullable: true, is_key: false }
}

type TableFormValues = {
  name: string
  columns: (ColumnDefinition & { columnId?: string })[]
}

export function TableEditor({
  modelId,
  table,
  onClose,
}: {
  modelId: string
  table?: TableDetails
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const {
    control,
    getValues,
    handleSubmit,
    register,
    setValue,
    watch,
    formState: { errors },
  } = useForm<TableFormValues>({
    defaultValues: {
      name: table?.name ?? "",
      columns: table?.columns.map(({ id, ...column }) => ({
        ...column,
        columnId: id,
      })) ?? [blankColumn()],
    },
  })
  const { fields, append, move, remove } = useFieldArray({
    control,
    name: "columns",
  })
  const columns = watch("columns")
  const save = useMutation({
    mutationFn: ({ name, columns }: TableFormValues) =>
      table
        ? DataModelsService.updateModelTable({
            modelId,
            tableId: table.id,
            requestBody: {
              name: name.trim(),
              revision: table.revision,
              columns: columns.map(({ columnId, ...column }) => ({
                ...column,
                id: columnId,
                name: column.name.trim(),
              })),
            },
          })
        : DataModelsService.createModelTable({
            modelId,
            requestBody: {
              name: name.trim(),
              columns: columns.map(({ name, data_type, nullable, is_key }) => ({
                name: name.trim(),
                data_type,
                nullable,
                is_key,
              })),
            },
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["data-model", modelId] })
      onClose()
    },
  })

  return (
    <section className="pm-card">
      <div className="pm-section-heading">
        <h2>{table ? "Редактирование таблицы" : "Новая таблица"}</h2>
      </div>
      <form
        className="pm-data-form"
        onSubmit={handleSubmit((values) => save.mutate(values))}
      >
        <fieldset className="pm-data-form" disabled={save.isPending}>
          <label className="pm-data-field">
            Название таблицы
            <input
              maxLength={120}
              required
              {...register("name", {
                validate: (name) =>
                  !!name.trim() || "Укажите название таблицы.",
              })}
            />
            {errors.name?.message && (
              <small role="alert">{errors.name.message}</small>
            )}
          </label>
          <div className="pm-data-columns">
            {fields.map((field, index) => {
              const column = columns[index]
              const error = errors.columns?.[index]?.name?.message
              const isKey = column?.is_key ?? field.is_key
              return (
                <fieldset className="pm-data-column" key={field.id}>
                  <legend>Колонка {index + 1}</legend>
                  <label className="pm-data-field">
                    Название колонки
                    <input
                      required
                      maxLength={120}
                      aria-invalid={!!error}
                      {...register(`columns.${index}.name`, {
                        validate: (value) => {
                          const name = value.trim().toLowerCase()
                          if (!name) return "Укажите название колонки."
                          return (
                            !getValues("columns").some(
                              (other, otherIndex) =>
                                otherIndex < index &&
                                other.name.trim().toLowerCase() === name,
                            ) || "Колонка с таким названием уже есть."
                          )
                        },
                      })}
                    />
                    {error && <small role="alert">{error}</small>}
                  </label>
                  <ChoiceField
                    title="Тип данных"
                    value={column?.data_type ?? field.data_type}
                    options={dataTypes}
                    onChange={(type) =>
                      setValue(`columns.${index}.data_type`, type)
                    }
                  />
                  <div className="pm-data-column-flags">
                    <label>
                      <input
                        type="checkbox"
                        checked={isKey}
                        onChange={(event) => {
                          setValue(
                            `columns.${index}.is_key`,
                            event.target.checked,
                          )
                          if (event.target.checked)
                            setValue(`columns.${index}.nullable`, false)
                        }}
                      />{" "}
                      Ключ
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        disabled={isKey}
                        checked={!(column?.nullable ?? field.nullable)}
                        onChange={(event) =>
                          setValue(
                            `columns.${index}.nullable`,
                            !event.target.checked,
                          )
                        }
                      />{" "}
                      Обязательная
                    </label>
                  </div>
                  <div className="pm-inline pm-data-column-actions">
                    <button
                      className="pm-icon"
                      type="button"
                      aria-label={`Поднять колонку ${index + 1}`}
                      disabled={index === 0}
                      onClick={() => move(index, index - 1)}
                    >
                      <FiArrowUp aria-hidden="true" />
                    </button>
                    <button
                      className="pm-icon"
                      type="button"
                      aria-label={`Опустить колонку ${index + 1}`}
                      disabled={index === fields.length - 1}
                      onClick={() => move(index, index + 1)}
                    >
                      <FiArrowDown aria-hidden="true" />
                    </button>
                    <button
                      className="pm-icon"
                      type="button"
                      aria-label={`Удалить колонку ${index + 1}`}
                      disabled={fields.length === 1}
                      onClick={() => remove(index)}
                    >
                      <FiTrash2 aria-hidden="true" />
                    </button>
                  </div>
                </fieldset>
              )
            })}
          </div>
          <button
            type="button"
            className="pm-btn pm-soft pm-data-add-column"
            onClick={() => append(blankColumn())}
          >
            <FiPlus aria-hidden="true" /> Добавить колонку
          </button>
        </fieldset>
        {save.isError && (
          <Problem
            error={save.error}
            fallback="Не удалось сохранить таблицу."
          />
        )}
        <div className="pm-inline">
          <button
            type="button"
            className="pm-btn"
            disabled={save.isPending}
            onClick={onClose}
          >
            Отмена
          </button>
          <button
            type="submit"
            className="pm-btn pm-primary"
            disabled={save.isPending}
          >
            {save.isPending ? "Сохранение…" : "Сохранить таблицу"}
          </button>
        </div>
      </form>
    </section>
  )
}
