import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { FiArrowRight, FiPlus } from "react-icons/fi"
import { DataModelsService } from "@/client"
import { MiningHeader, Problem } from "@/components/ProcessMining/Shared"

export const Route = createFileRoute("/_layout/data-models/")({
  component: DataModels,
})

function DataModels() {
  const models = useQuery({
    queryKey: ["data-models"],
    queryFn: () => DataModelsService.listDataModels(),
  })

  return (
    <div className="pm">
      <MiningHeader />
      <main className="pm-page pm-data-page">
        <div className="pm-page-heading">
          <h1>Модели данных</h1>
          <Link className="pm-btn pm-primary" to="/data-models/new">
            <FiPlus aria-hidden="true" /> Создать модель
          </Link>
        </div>
        <section className="pm-card" aria-label="Список моделей данных">
          {models.isPending && <output>Загрузка моделей…</output>}
          {models.isError && (
            <Problem
              error={models.error}
              fallback="Не удалось загрузить модели данных."
              retry={() => models.refetch()}
            />
          )}
          {models.data?.length === 0 && <p>Моделей пока нет.</p>}
          {!!models.data?.length && (
            <ul className="pm-data-list">
              {models.data.map((model) => (
                <li key={model.id}>
                  <Link
                    className="pm-data-list-link"
                    to="/data-models/$modelId"
                    params={{ modelId: model.id }}
                  >
                    <strong>{model.name}</strong>
                    <FiArrowRight aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  )
}
