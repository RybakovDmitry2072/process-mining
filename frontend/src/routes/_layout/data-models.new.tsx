import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import { FiArrowLeft, FiArrowRight, FiDatabase, FiZap } from "react-icons/fi"
import { DataModelsService } from "@/client"
import { ModelNameForm } from "@/components/ProcessMining/DataModelForms"
import { MiningHeader } from "@/components/ProcessMining/Shared"

export const Route = createFileRoute("/_layout/data-models/new")({
  component: CreateDataModel,
})

function CreateDataModel() {
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const [custom, setCustom] = useState(false)
  const create = useMutation({
    mutationFn: (name: string) =>
      DataModelsService.createDataModel({ requestBody: { name } }),
    onSuccess: (model) => {
      void queryClient.invalidateQueries({ queryKey: ["data-models"] })
      void navigate({
        to: "/data-models/$modelId",
        params: { modelId: model.id },
      })
    },
  })

  return (
    <div className="pm">
      <MiningHeader />
      <main className="pm-page pm-data-page">
        <Link to="/data-models" className="pm-back pm-data-back">
          <FiArrowLeft aria-hidden="true" /> Модели данных
        </Link>
        <div className="pm-page-heading">
          <h1>
            {custom
              ? "Самостоятельная работа с данными"
              : "Создать модель данных"}
          </h1>
        </div>
        {custom ? (
          <section className="pm-card">
            <ModelNameForm
              initialName=""
              submitLabel="Создать модель"
              pending={create.isPending}
              error={create.error}
              fallback="Не удалось создать модель данных."
              onSubmit={create.mutate}
              onCancel={() => {
                create.reset()
                setCustom(false)
              }}
            />
          </section>
        ) : (
          <div className="pm-data-options">
            <Link to="/import" className="pm-card pm-data-option">
              <span className="pm-data-option-icon">
                <FiZap aria-hidden="true" />
              </span>
              <span className="pm-data-option-title">Быстрый старт</span>
              <span className="pm-data-option-description">
                Загрузите готовый журнал событий из CSV или Excel.
              </span>
              <FiArrowRight aria-hidden="true" />
            </Link>
            <button
              type="button"
              className="pm-card pm-data-option"
              onClick={() => setCustom(true)}
            >
              <span className="pm-data-option-icon">
                <FiDatabase aria-hidden="true" />
              </span>
              <span className="pm-data-option-title">
                Самостоятельная работа с данными
              </span>
              <span className="pm-data-option-description">
                Создайте таблицы для данных из нескольких источников.
              </span>
              <FiArrowRight aria-hidden="true" />
            </button>
          </div>
        )}
      </main>
    </div>
  )
}
