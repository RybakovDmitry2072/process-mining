import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { type ReactNode, useRef, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { FiCheck, FiUploadCloud } from "react-icons/fi"
import {
  ApiError,
  type ColumnType,
  type CsvSource,
  type EventMapping,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  ImportsService,
  type ImportUploadResponse,
  type InvalidEventRowsResponse,
  type PreviewColumn,
  type PreviewError,
} from "@/client"
import { MiningHeader, Problem } from "./Shared"

const steps = [
  ["Файл", "Загрузите файл и настройте чтение"],
  ["Типы данных", "Проверьте типы и формат даты"],
  ["Роли колонок", "Назначьте роли исходным колонкам"],
  ["Проверка", "Проверьте строки перед сохранением"],
] as const

const types: Record<ColumnType["data_type"], string> = {
  string: "Строка",
  integer: "Целое число",
  number: "Число",
  boolean: "Логический",
  datetime: "Дата и время",
}

const roles = {
  skip: "Пропустить",
  case_id: "ID экземпляра",
  activity: "Действие",
  occurred_at: "Время события",
  started_at: "Начало действия",
  ended_at: "Окончание действия",
  source_event_id: "ID события",
  sort_order: "Порядок сортировки",
  case_attributes: "Атрибут экземпляра",
  event_attributes: "Атрибут события",
}

type Role = keyof typeof roles
const roleTypes: Partial<Record<Role, ColumnType["data_type"]>> = {
  case_id: "string",
  activity: "string",
  source_event_id: "string",
  sort_order: "integer",
  occurred_at: "datetime",
  started_at: "datetime",
  ended_at: "datetime",
}

const roleAliases: Partial<Record<Role, string[]>> = {
  case_id: [
    "case_id",
    "order_id",
    "request_id",
    "№ заявки",
    "id экземпляра",
    "id кейса",
  ],
  activity: ["activity", "action", "операция", "действие"],
  occurred_at: [
    "timestamp",
    "occurred_at",
    "event_time",
    "time",
    "когда",
    "время события",
  ],
  started_at: ["started_at", "start_time", "начало"],
  ended_at: ["ended_at", "end_time", "окончание"],
  source_event_id: ["event_id", "source_event_id"],
  sort_order: ["sort_order"],
}

interface Settings {
  timezone: string
  datetimeFormat: string
  columns: { type: ColumnType["data_type"]; role: Role }[]
}

function suggestColumns(columns: PreviewColumn[]): Settings["columns"] {
  const claimed = new Set<Role>()
  return columns.map((column) => {
    const role =
      (Object.keys(roleAliases) as Role[]).find(
        (candidate) =>
          !claimed.has(candidate) &&
          roleAliases[candidate]?.includes(column.name.trim().toLowerCase()),
      ) ?? "skip"
    claimed.add(role)
    return { type: roleTypes[role] ?? column.data_type, role }
  })
}

function getMapping(columns: Settings["columns"]): EventMapping | undefined {
  const index = (role: Role) =>
    columns.findIndex((column) => column.role === role)
  const indices = (role: Role) =>
    columns.flatMap((column, i) => (column.role === role ? [i] : []))
  const caseId = index("case_id")
  const activity = index("activity")
  if (
    caseId < 0 ||
    activity < 0 ||
    !["occurred_at", "started_at", "ended_at"].some(
      (role) => index(role as Role) >= 0,
    )
  )
    return
  const mapping: EventMapping = {
    case_id: caseId,
    activity,
    case_attributes: indices("case_attributes"),
    event_attributes: indices("event_attributes"),
  }
  for (const role of [
    "occurred_at",
    "started_at",
    "ended_at",
    "source_event_id",
    "sort_order",
  ] as const) {
    const value = index(role)
    if (value >= 0) mapping[role] = value
  }
  return mapping
}

function RowErrors({ errors }: { errors: PreviewError[] }) {
  if (!errors.length) return null
  return (
    <ul className="pm-row-errors" role="alert">
      {errors.map((error, i) => (
        <li key={i}>
          Строка {error.row}
          {error.column_index >= 0 && `, колонка ${error.column_index + 1}`}.{" "}
          {error.message}
        </li>
      ))}
    </ul>
  )
}

function PreviewTable({
  data,
  typed,
  header,
}: {
  data: ImportPreviewResponse
  typed?: boolean
  header?: (column: PreviewColumn) => ReactNode
}) {
  return (
    <div className="pm-table-wrap pm-preview-table">
      <table className="pm-table">
        <thead>
          <tr>
            <th>Строка</th>
            {data.columns.map((column) => (
              <th key={column.index}>
                {column.name}
                {header?.(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr
              key={row.row}
              className={row.errors?.length ? "pm-invalid-row" : undefined}
            >
              <td>{row.row}</td>
              {(typed ? (row.typed_values ?? row.values) : row.values).map(
                (value, i) => (
                  <td key={i}>{value === null ? "—" : String(value)}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ImportWizard() {
  const [step, setStep] = useState(0)
  const [draft, setDraft] = useState<ImportUploadResponse>()
  const [source, setSource] = useState<ImportPreviewRequest["source"]>({})
  const [raw, setRaw] = useState(false)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { control, register, setValue, getValues } = useForm<Settings>({
    defaultValues: {
      timezone: "Europe/Moscow",
      datetimeFormat: "",
      columns: [],
    },
  })
  const {
    columns: watchedColumns,
    timezone = "",
    datetimeFormat = "",
  } = useWatch({ control })
  const columns = (watchedColumns ?? []).map(({ type, role }) => ({
    type: type ?? "string",
    role: role ?? "skip",
  }))
  const mapping = getMapping(columns)
  const settings = {
    source,
    timezone: timezone.trim(),
    column_types: Object.fromEntries(
      columns.map(({ type }, index) => [
        index,
        {
          data_type: type,
          ...(type === "datetime" &&
            datetimeFormat.trim() && {
              datetime_format: datetimeFormat.trim(),
            }),
        },
      ]),
    ),
  }
  const upload = useMutation({
    mutationFn: (file: File) =>
      ImportsService.uploadImport({ formData: { file } }),
    onSuccess: (result) => {
      setSource(
        result.format === "xlsx"
          ? { sheet_name: result.sheet_names[0] ?? "" }
          : { delimiter: ",", encoding: "utf-8" },
      )
      setValue("columns", [])
      setDraft(result)
    },
  })
  const sourcePreview = useQuery({
    queryKey: ["import-source", draft?.import_id, source],
    queryFn: () =>
      ImportsService.previewImport({
        importId: draft!.import_id,
        requestBody: { source },
      }),
    enabled: !!draft,
    retry: false,
  })
  const previewBody = { ...settings, ...(step === 3 && { mapping }) }
  const preview = useQuery({
    queryKey: ["import-preview", draft?.import_id, previewBody],
    queryFn: () =>
      ImportsService.previewImport({
        importId: draft!.import_id,
        requestBody: previewBody,
      }),
    enabled:
      !!draft &&
      step > 0 &&
      columns.length > 0 &&
      !!settings.timezone &&
      (step !== 3 || !!mapping),
    retry: false,
  })
  const save = useMutation({
    mutationFn: () =>
      ImportsService.commitImport({
        importId: draft!.import_id,
        requestBody: { ...settings, mapping: mapping! },
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["logs"] })
      void navigate({ to: "/logs/$logId", params: { logId: result.log_id } })
    },
  })
  const sourceData = sourcePreview.data
  const previewErrors =
    preview.data?.rows.flatMap((row) => row.errors ?? []) ?? []
  const commitErrors =
    save.error instanceof ApiError
      ? ((save.error.body as Partial<InvalidEventRowsResponse> | null)
          ?.errors ?? [])
      : []

  function chooseFile(file?: File) {
    if (!file || upload.isPending) return
    setDraft(undefined)
    upload.mutate(file)
  }

  function goTo(next: number) {
    if (
      step === 0 &&
      next === 1 &&
      sourceData &&
      getValues("columns").length === 0
    ) {
      setValue("columns", suggestColumns(sourceData.columns))
    }
    save.reset()
    setStep(next)
  }

  function assignRole(index: number, role: Role) {
    if (roleTypes[role]) {
      const previous = getValues("columns").findIndex(
        (column) => column.role === role,
      )
      if (previous >= 0 && previous !== index)
        setValue(`columns.${previous}.role`, "skip")
      setValue(`columns.${index}.type`, roleTypes[role]!)
    }
    setValue(`columns.${index}.role`, role)
  }

  function changeSource(value: ImportPreviewRequest["source"]) {
    setValue("columns", [])
    setSource(value)
  }

  const nextLabels = [
    "Настроить типы",
    "Назначить роли",
    "К проверке",
    "Импортировать журнал",
  ]
  const blocked = [
    !sourceData || upload.isPending,
    !preview.data || previewErrors.length > 0,
    !mapping,
    !preview.data || previewErrors.length > 0 || save.isPending,
  ][step]

  return (
    <div className="pm">
      <MiningHeader />
      <main className="pm-page pm-import-page">
        <div className="pm-breadcrumb">
          <Link to="/logs">Журналы</Link>
          <span>/</span>Импорт журнала
        </div>
        <div className="pm-import-grid">
          <ol className="pm-card pm-steps">
            {steps.map(([title], i) => (
              <li key={title}>
                <button
                  type="button"
                  disabled={i >= step || save.isPending}
                  aria-current={i === step ? "step" : undefined}
                  onClick={() => goTo(i)}
                >
                  <span>{i < step ? <FiCheck /> : i + 1}</span>
                  {title}
                </button>
              </li>
            ))}
          </ol>
          <section className="pm-card pm-import-card">
            <h1>{steps[step][0]}</h1>
            <p className="pm-subtitle">{steps[step][1]}</p>
            {step === 0 && (
              <>
                <input
                  ref={fileInput}
                  className="pm-sr-only"
                  tabIndex={-1}
                  aria-label="Файл журнала"
                  type="file"
                  accept=".csv,.xlsx"
                  onChange={(event) => {
                    chooseFile(event.target.files?.[0])
                    event.target.value = ""
                  }}
                />
                {!draft ? (
                  <section
                    aria-label="Зона загрузки файла"
                    className={`pm-upload ${dragging ? "pm-upload-active" : ""}`}
                    onDragOver={(event) => {
                      event.preventDefault()
                      setDragging(true)
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(event) => {
                      event.preventDefault()
                      setDragging(false)
                      chooseFile(event.dataTransfer.files[0])
                    }}
                  >
                    <FiUploadCloud aria-hidden size={24} />
                    <h2>Перетащите CSV или XLSX сюда</h2>
                    <p>До 10 МБ и 20 000 непустых строк</p>
                    <button
                      className="pm-btn pm-primary"
                      type="button"
                      disabled={upload.isPending}
                      onClick={() => fileInput.current?.click()}
                    >
                      {upload.isPending ? "Загрузка…" : "Выбрать файл"}
                    </button>
                  </section>
                ) : (
                  <>
                    <div className="pm-inline pm-file-name">
                      <span className="pm-badge pm-green">
                        {draft.format.toUpperCase()}
                      </span>
                      <strong>{draft.file_name}</strong>
                      <button
                        type="button"
                        className="pm-btn pm-ghost"
                        onClick={() => fileInput.current?.click()}
                      >
                        Заменить файл
                      </button>
                    </div>
                    <div className="pm-inline pm-source-fields">
                      {"sheet_name" in source ? (
                        <label>
                          Лист Excel
                          <select
                            value={source.sheet_name}
                            onChange={(event) =>
                              changeSource({ sheet_name: event.target.value })
                            }
                          >
                            {draft.sheet_names.map((name) => (
                              <option key={name}>{name}</option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <>
                          <label>
                            Разделитель
                            <select
                              value={source.delimiter}
                              onChange={(event) =>
                                changeSource({
                                  ...source,
                                  delimiter: event.target
                                    .value as CsvSource["delimiter"],
                                })
                              }
                            >
                              <option value=",">Запятая</option>
                              <option value=";">Точка с запятой</option>
                              <option value={"\t"}>Табуляция</option>
                            </select>
                          </label>
                          <label>
                            Кодировка
                            <select
                              value={source.encoding}
                              onChange={(event) =>
                                changeSource({
                                  ...source,
                                  encoding: event.target
                                    .value as CsvSource["encoding"],
                                })
                              }
                            >
                              <option value="utf-8">UTF-8</option>
                              <option value="windows-1251">Windows-1251</option>
                            </select>
                          </label>
                        </>
                      )}
                    </div>
                    {sourcePreview.isPending && <output>Читаем файл…</output>}
                    {sourcePreview.isError && (
                      <Problem
                        error={sourcePreview.error}
                        fallback="Не удалось прочитать файл."
                        retry={() => sourcePreview.refetch()}
                      />
                    )}
                    {sourceData && (
                      <>
                        <h2 className="pm-preview-title">Предпросмотр файла</h2>
                        <PreviewTable data={sourceData} />
                      </>
                    )}
                  </>
                )}
                {upload.isError && (
                  <Problem
                    error={upload.error}
                    fallback="Не удалось загрузить файл."
                  />
                )}
              </>
            )}
            {step === 1 && sourceData && (
              <>
                <div className="pm-inline pm-source-fields">
                  <label>
                    Часовой пояс дат
                    <input
                      {...register("timezone")}
                      placeholder="Europe/Moscow"
                    />
                  </label>
                  <label>
                    Формат даты
                    <input
                      {...register("datetimeFormat")}
                      placeholder="Автоматически"
                    />
                  </label>
                </div>
                <p className="pm-hint">
                  Укажите формат при необходимости, например %d.%m.%Y %H:%M.
                  Строковый тип сохраняет ведущие нули.
                </p>
                <div className="pm-inline pm-preview-tabs">
                  <button
                    type="button"
                    className={`pm-btn ${raw ? "pm-ghost" : "pm-soft"}`}
                    aria-pressed={!raw}
                    onClick={() => setRaw(false)}
                  >
                    После преобразования
                  </button>
                  <button
                    type="button"
                    className={`pm-btn ${raw ? "pm-soft" : "pm-ghost"}`}
                    aria-pressed={raw}
                    onClick={() => setRaw(true)}
                  >
                    Исходные значения
                  </button>
                  {!raw && <span className="pm-badge">Даты в UTC</span>}
                  {preview.isFetching && <output>Проверяем типы…</output>}
                </div>
                <PreviewTable
                  data={(!raw && preview.data) || sourceData}
                  typed={!raw}
                  header={(column) => (
                    <select
                      aria-label={`Тип колонки ${column.name}`}
                      {...register(`columns.${column.index}.type`)}
                    >
                      {Object.entries(types).map(([value, name]) => (
                        <option key={value} value={value}>
                          {name}
                        </option>
                      ))}
                    </select>
                  )}
                />
              </>
            )}
            {step === 2 && sourceData && (
              <>
                <div className="pm-section-heading">
                  <span className={`pm-badge ${mapping ? "pm-green" : ""}`}>
                    {mapping
                      ? "Обязательные роли назначены"
                      : "Назначьте ID, действие и хотя бы одну роль времени"}
                  </span>
                  <button
                    type="button"
                    className="pm-btn"
                    onClick={() =>
                      columns.forEach(({ role }, i) => {
                        if (role === "skip") assignRole(i, "event_attributes")
                      })
                    }
                  >
                    Остальные колонки — атрибуты событий
                  </button>
                </div>
                <PreviewTable
                  data={sourceData}
                  header={(column) => (
                    <select
                      aria-label={`Роль колонки ${column.name}`}
                      value={columns[column.index]?.role ?? "skip"}
                      onChange={(event) =>
                        assignRole(column.index, event.target.value as Role)
                      }
                    >
                      {Object.entries(roles).map(([value, name]) => (
                        <option key={value} value={value}>
                          {name}
                        </option>
                      ))}
                    </select>
                  )}
                />
                <p className="pm-hint">
                  При назначении роли тип колонки приводится к формату, который
                  требуется для этой роли.
                </p>
              </>
            )}
            {step === 3 && (
              <>
                {preview.isFetching && <output>Проверяем строки…</output>}
                {preview.data && (
                  <>
                    <div className="pm-note">
                      <strong>
                        {previewErrors.length
                          ? "Исправьте ошибки предпросмотра"
                          : "Предпросмотр готов"}
                      </strong>
                      <p>
                        При сохранении система проверит весь файл. Даты в
                        таблице приведены к UTC.
                      </p>
                    </div>
                    <PreviewTable data={preview.data} typed />
                    <p className="pm-hint">
                      {draft?.file_name} ·{" "}
                      {"sheet_name" in source && `${source.sheet_name} · `}
                      {settings.timezone}
                    </p>
                  </>
                )}
                {save.isError && (
                  <Problem
                    error={save.error}
                    fallback="Не удалось сохранить журнал."
                  />
                )}
                <RowErrors errors={commitErrors} />
              </>
            )}
            {(step === 1 || step === 3) && (
              <>
                {preview.isError && (
                  <Problem
                    error={preview.error}
                    fallback="Не удалось проверить строки."
                    retry={() => preview.refetch()}
                  />
                )}
                <RowErrors errors={previewErrors} />
              </>
            )}
            <footer className="pm-import-footer">
              {step === 0 ? (
                <Link className="pm-btn" to="/logs">
                  Отмена
                </Link>
              ) : (
                <button
                  type="button"
                  className="pm-btn"
                  disabled={save.isPending}
                  onClick={() => goTo(step - 1)}
                >
                  Назад
                </button>
              )}
              <button
                type="button"
                className="pm-btn pm-primary"
                disabled={blocked}
                onClick={() => (step === 3 ? save.mutate() : goTo(step + 1))}
              >
                {save.isPending ? "Сохраняем…" : nextLabels[step]}
              </button>
            </footer>
          </section>
        </div>
      </main>
    </div>
  )
}
