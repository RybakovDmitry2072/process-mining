import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { type ConnectionDetails, SourcesService } from "@/client"
import { Problem } from "../Shared"
import { ConnectionForm, sourceKinds } from "./ConnectionForm"
import { SourceBrowser } from "./SourceBrowser"

export function SourcesPanel() {
  const cache = useQueryClient()
  const [selectedId, setSelectedId] = useState("")
  const [editing, setEditing] = useState<ConnectionDetails | "new">()
  const [deleting, setDeleting] = useState(false)
  const sources = useQuery({
    queryKey: ["sources"],
    queryFn: () => SourcesService.listSources(),
  })
  const selected = sources.data?.find((source) => source.id === selectedId)
  const remove = useMutation({
    mutationFn: (connectionId: string) =>
      SourcesService.deleteSource({ connectionId }),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["sources"] })
      cache.removeQueries({ queryKey: ["source", selectedId] })
      setSelectedId("")
      setDeleting(false)
    },
  })

  if (editing)
    return (
      <ConnectionForm
        source={editing === "new" ? undefined : editing}
        onClose={() => setEditing(undefined)}
        onSaved={(source) => {
          setEditing(undefined)
          setSelectedId(source.id)
        }}
      />
    )

  return (
    <section className="pm-card pm-data-form" aria-label="Источники данных">
      <div className="pm-section-heading">
        <h2>Источники данных</h2>
        <button
          type="button"
          className="pm-btn pm-primary"
          onClick={() => setEditing("new")}
        >
          Добавить источник
        </button>
      </div>
      {sources.isPending && <output>Загрузка подключений…</output>}
      {sources.isError && (
        <Problem
          error={sources.error}
          fallback="Не удалось загрузить источники."
          retry={() => sources.refetch()}
        />
      )}
      {sources.data?.length === 0 && <p>Добавьте подключение к базе данных.</p>}
      <div className="pm-inline">
        {sources.data?.map((source) => (
          <button
            type="button"
            key={source.id}
            className={
              source.id === selectedId ? "pm-btn pm-primary" : "pm-btn"
            }
            onClick={() => {
              setSelectedId(source.id)
              setDeleting(false)
              remove.reset()
            }}
          >
            {source.name}
          </button>
        ))}
      </div>
      {selected && (
        <div className="pm-data-form" key={selected.id}>
          <div className="pm-section-heading">
            <div>
              <h3>{selected.name}</h3>
              <p className="pm-subtitle">
                {sourceKinds.find(([kind]) => kind === selected.kind)?.[1]} ·{" "}
                {selected.host}:{selected.port} · {selected.database}
              </p>
            </div>
            <div className="pm-inline">
              <button
                type="button"
                className="pm-btn"
                onClick={() => setEditing(selected)}
              >
                Редактировать
              </button>
              <button
                type="button"
                className="pm-btn pm-data-danger"
                onClick={() => setDeleting(true)}
              >
                Удалить источник
              </button>
            </div>
          </div>
          {deleting ? (
            <div className="pm-data-form">
              <p>Удалить подключение «{selected.name}»?</p>
              {remove.isError && (
                <Problem
                  error={remove.error}
                  fallback="Не удалось удалить подключение."
                />
              )}
              <div className="pm-inline">
                <button
                  type="button"
                  className="pm-btn"
                  disabled={remove.isPending}
                  onClick={() => setDeleting(false)}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="pm-btn pm-data-danger"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(selected.id)}
                >
                  Подтвердить удаление
                </button>
              </div>
            </div>
          ) : (
            <SourceBrowser connectionId={selected.id} />
          )}
        </div>
      )}
    </section>
  )
}
