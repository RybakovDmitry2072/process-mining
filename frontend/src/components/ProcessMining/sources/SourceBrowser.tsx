import { useMutation, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { SourcesService } from "@/client"
import { ChoiceField } from "../ChoiceField"
import { Problem } from "../Shared"

export function SourceBrowser({ connectionId }: { connectionId: string }) {
  const [mode, setMode] = useState<"table" | "query">("table")
  const [schema, setSchema] = useState("")
  const [table, setTable] = useState("")
  const [sql, setSql] = useState("")
  const [browsing, setBrowsing] = useState(false)
  const check = useMutation({
    mutationFn: () => SourcesService.checkSource({ connectionId }),
    onSuccess: () => setBrowsing(true),
  })
  const schemas = useQuery({
    queryKey: ["source", connectionId, "schemas"],
    queryFn: () => SourcesService.sourceSchemas({ connectionId }),
    enabled: browsing,
    retry: false,
  })
  const tables = useQuery({
    queryKey: ["source", connectionId, "tables", schema],
    queryFn: () =>
      SourcesService.sourceTables({
        connectionId,
        schemaName: schema || undefined,
      }),
    enabled: browsing && mode === "table",
    retry: false,
  })
  const preview = useMutation({
    mutationFn: () =>
      SourcesService.previewSource({
        connectionId,
        requestBody: {
          mode,
          schema_name: schema || null,
          table_name: table,
          query: sql,
        },
      }),
  })

  return (
    <div className="pm-data-form">
      <div className="pm-inline">
        <button
          type="button"
          className="pm-btn pm-soft"
          disabled={check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending ? "Подключение…" : "Проверить подключение"}
        </button>
        {check.data && <output>{check.data.message}</output>}
      </div>
      {check.isError && (
        <Problem
          error={check.error}
          fallback="Не удалось подключиться к источнику."
        />
      )}
      <ChoiceField
        title="Читать данные из"
        value={mode}
        options={[
          ["table", "Таблица или представление"],
          ["query", "SQL-запрос"],
        ]}
        onChange={(value) => {
          setMode(value)
          preview.reset()
        }}
      />
      {mode === "table" ? (
        <div className="pm-data-form">
          {!browsing && (
            <p>Проверьте подключение, чтобы получить список таблиц.</p>
          )}
          {schemas.isError && (
            <Problem
              error={schemas.error}
              fallback="Не удалось получить схемы."
              retry={() => schemas.refetch()}
            />
          )}
          {schemas.isFetching && <output>Загрузка схем…</output>}
          {browsing && (
            <ChoiceField
              title="Схема"
              value={schema || "__default__"}
              options={[
                ["__default__", "Схема по умолчанию"],
                ...(schemas.data ?? []).map((name): [string, string] => [
                  name,
                  name,
                ]),
              ]}
              onChange={(value) => {
                setSchema(value === "__default__" ? "" : value)
                setTable("")
                preview.reset()
              }}
            />
          )}
          {tables.isError && (
            <Problem
              error={tables.error}
              fallback="Не удалось получить таблицы."
              retry={() => tables.refetch()}
            />
          )}
          {tables.isFetching && <output>Загрузка таблиц…</output>}
          {tables.data &&
            (tables.data.length ? (
              <ChoiceField
                title="Таблица или представление"
                value={table}
                options={tables.data.map((item) => [
                  item.name,
                  item.kind === "view"
                    ? `${item.name} (представление)`
                    : item.name,
                ])}
                onChange={(value) => {
                  setTable(value)
                  preview.reset()
                }}
              />
            ) : (
              <p>В выбранной схеме доступных таблиц нет.</p>
            ))}
        </div>
      ) : (
        <label className="pm-data-field pm-source-query">
          SQL-запрос
          <textarea
            rows={7}
            value={sql}
            spellCheck={false}
            onChange={(event) => {
              setSql(event.target.value)
              preview.reset()
            }}
            placeholder="SELECT * FROM ..."
          />
        </label>
      )}
      <div>
        <button
          type="button"
          className="pm-btn pm-primary"
          disabled={
            preview.isPending || (mode === "table" ? !table : !sql.trim())
          }
          onClick={() => preview.mutate()}
        >
          {preview.isPending ? "Чтение данных…" : "Предпросмотр"}
        </button>
      </div>
      {preview.isError && (
        <Problem
          error={preview.error}
          fallback="Не удалось прочитать данные."
        />
      )}
      {preview.data && (
        <section className="pm-data-form" aria-label="Предпросмотр данных">
          <h3>Предпросмотр данных</h3>
          <div className="pm-table-wrap">
            <table className="pm-table">
              <thead>
                <tr>
                  {preview.data.columns.map((column, index) => (
                    <th key={index}>
                      {column.name}
                      <small>{column.data_type}</small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.data.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((value, index) => (
                      <td key={index}>
                        {value === null ? "NULL" : String(value)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <output>
            {preview.data.rows.length} строк
            {preview.data.truncated ? ". Показаны первые 50 строк." : ""}
          </output>
        </section>
      )}
    </div>
  )
}
