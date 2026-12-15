import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import { FiArrowLeft, FiPlus } from "react-icons/fi"
import { type DataModelDetails, DataModelsService } from "@/client"
import {
  ModelNameForm,
  TableEditor,
} from "@/components/ProcessMining/DataModelForms"
import { MiningHeader, Problem } from "@/components/ProcessMining/Shared"
import { SourcesPanel } from "@/components/ProcessMining/sources/SourcesPanel"

export const Route = createFileRoute("/_layout/data-models/$modelId")({
  component: DataModelPage,
})

function DataModelPage() {
  const { modelId } = Route.useParams()
  const model = useQuery({
    queryKey: ["data-model", modelId],
    queryFn: () => DataModelsService.getDataModel({ modelId }),
  })

  return (
    <div className="pm">
      <MiningHeader />
      <main className="pm-page pm-data-page">
        <Link to="/data-models" className="pm-back pm-data-back">
          <FiArrowLeft aria-hidden="true" /> Модели данных
        </Link>
        {model.isError ? (
          <Problem
            error={model.error}
            fallback="Не удалось загрузить модель."
            retry={() => model.refetch()}
          />
        ) : model.data ? (
          <ModelWorkspace key={modelId} model={model.data} />
        ) : (
          <output>Загрузка модели…</output>
        )}
      </main>
    </div>
  )
}

type WorkspaceAction =
  | { kind: "rename" }
  | { kind: "delete-model" }
  | { kind: "create-table" }
  | {
      kind: "edit-table" | "delete-table"
      table: DataModelDetails["tables"][number]
    }

function ModelWorkspace({ model }: { model: DataModelDetails }) {
  const queryClient = useQueryClient()
  const navigate = Route.useNavigate()
  const [step, setStep] = useState<"tables" | "sources">("tables")
  const [action, setAction] = useState<WorkspaceAction>()
  const rename = useMutation({
    mutationFn: (name: string) =>
      DataModelsService.renameDataModel({
        modelId: model.id,
        requestBody: { name },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["data-models"] }),
        queryClient.invalidateQueries({ queryKey: ["data-model", model.id] }),
      ])
      setAction(undefined)
    },
  })
  const remove = useMutation({
    mutationFn: (tableId?: string) =>
      tableId
        ? DataModelsService.deleteModelTable({ modelId: model.id, tableId })
        : DataModelsService.deleteDataModel({ modelId: model.id }),
    onSuccess: async (_, tableId) => {
      if (tableId) {
        await queryClient.invalidateQueries({
          queryKey: ["data-model", model.id],
        })
        setAction(undefined)
      } else {
        void queryClient.invalidateQueries({ queryKey: ["data-models"] })
        await navigate({ to: "/data-models" })
        queryClient.removeQueries({ queryKey: ["data-model", model.id] })
      }
    },
  })

  const editing =
    action?.kind === "create-table" || action?.kind === "edit-table"
  const deleting =
    action?.kind === "delete-model" || action?.kind === "delete-table"
  const affectedTable =
    action?.kind === "delete-table" ? action.table : undefined

  return (
    <div className="pm-data-workspace">
      <div className="pm-page-heading">
        <h1>{model.name}</h1>
        {!action && (
          <div className="pm-inline">
            <button
              type="button"
              className="pm-btn"
              onClick={() => setAction({ kind: "rename" })}
            >
              Переименовать
            </button>
            <button
              type="button"
              className="pm-btn pm-data-danger"
              onClick={() => setAction({ kind: "delete-model" })}
            >
              Удалить модель
            </button>
          </div>
        )}
      </div>
      <nav className="pm-inline" aria-label="Подготовка данных">
        <button
          type="button"
          className={step === "tables" ? "pm-btn pm-primary" : "pm-btn"}
          disabled={!!action}
          aria-current={step === "tables" ? "step" : undefined}
          onClick={() => setStep("tables")}
        >
          Таблицы
        </button>
        <button
          type="button"
          className={step === "sources" ? "pm-btn pm-primary" : "pm-btn"}
          disabled={!!action}
          aria-current={step === "sources" ? "step" : undefined}
          onClick={() => setStep("sources")}
        >
          Загрузка
        </button>
      </nav>
      {action?.kind === "rename" && (
        <section className="pm-card">
          <ModelNameForm
            initialName={model.name}
            submitLabel="Сохранить название"
            error={rename.error}
            fallback="Не удалось переименовать модель."
            pending={rename.isPending}
            onSubmit={rename.mutate}
            onCancel={() => {
              rename.reset()
              setAction(undefined)
            }}
          />
        </section>
      )}
      {deleting && (
        <section
          className="pm-card pm-data-form"
          aria-label="Подтверждение удаления"
        >
          <p>
            {affectedTable
              ? `Удалить таблицу «${affectedTable.name}»?`
              : `Удалить модель «${model.name}» и все её таблицы?`}
          </p>
          {remove.isError && (
            <Problem
              error={remove.error}
              fallback="Не удалось завершить удаление."
            />
          )}
          <div className="pm-inline">
            <button
              type="button"
              className="pm-btn"
              disabled={remove.isPending}
              onClick={() => {
                remove.reset()
                setAction(undefined)
              }}
            >
              Отмена
            </button>
            <button
              type="button"
              className="pm-btn pm-data-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate(affectedTable?.id)}
            >
              {remove.isPending ? "Удаление…" : "Подтвердить удаление"}
            </button>
          </div>
        </section>
      )}
      {step === "sources" ? (
        <SourcesPanel />
      ) : editing ? (
        <TableEditor
          modelId={model.id}
          table={action.kind === "edit-table" ? action.table : undefined}
          onClose={() => setAction(undefined)}
        />
      ) : (
        <section className="pm-card" aria-label="Таблицы модели">
          <div className="pm-section-heading">
            <h2>Таблицы</h2>
            <button
              type="button"
              className="pm-btn pm-primary"
              disabled={!!action}
              onClick={() => setAction({ kind: "create-table" })}
            >
              <FiPlus aria-hidden="true" /> Добавить таблицу
            </button>
          </div>
          {model.tables.length === 0 ? (
            <p>Добавьте первую таблицу и опишите её колонки.</p>
          ) : (
            <div className="pm-table-wrap">
              <table className="pm-table">
                <thead>
                  <tr>
                    <th>Таблица</th>
                    <th>Колонки</th>
                    <th>Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {model.tables.map((table) => (
                    <tr key={table.id}>
                      <td>
                        <strong>{table.name}</strong>
                      </td>
                      <td>{table.columns.length}</td>
                      <td>
                        <div className="pm-inline">
                          <button
                            type="button"
                            className="pm-btn pm-soft"
                            aria-label={`Редактировать таблицу ${table.name}`}
                            disabled={!!action}
                            onClick={() =>
                              setAction({ kind: "edit-table", table })
                            }
                          >
                            Редактировать
                          </button>
                          <button
                            type="button"
                            className="pm-btn"
                            aria-label={`Удалить таблицу ${table.name}`}
                            disabled={!!action}
                            onClick={() =>
                              setAction({ kind: "delete-table", table })
                            }
                          >
                            Удалить
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
