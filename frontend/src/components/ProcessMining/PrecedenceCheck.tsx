import { useQuery } from "@tanstack/react-query"
import { useId, useState } from "react"
import {
  type AnalysisFilters,
  LogsService,
  type PrecedenceRule,
} from "@/client"
import { number } from "./model"
import { Problem } from "./Shared"

export function PrecedenceCheck({
  logId,
  activities,
  filters,
  openViolations,
  close,
}: {
  logId: string
  activities: string[]
  filters: AnalysisFilters
  openViolations: (rule: PrecedenceRule) => void
  close: () => void
}) {
  const titleId = useId()
  const [rule, setRule] = useState<PrecedenceRule>()
  const [error, setError] = useState("")
  const check = useQuery({
    queryKey: ["precedence", logId, filters, rule],
    queryFn: () => {
      if (!rule) throw new Error("Сначала выберите правило.")
      return LogsService.evaluatePrecedence({
        logId,
        requestBody: { filters, rule },
      })
    },
    enabled: !!rule,
    staleTime: Infinity,
  })
  return (
    <section
      className="pm-side-content pm-precedence"
      aria-labelledby={titleId}
    >
      <div className="pm-section-heading">
        <h2 id={titleId}>Проверка соответствия</h2>
        <button type="button" className="pm-btn pm-ghost" onClick={close}>
          Закрыть
        </button>
      </div>
      <p className="pm-hint">
        Проверяем, что в экземпляре перед зависимым действием уже было
        обязательное действие.
      </p>
      <form
        className="pm-field"
        onSubmit={(event) => {
          event.preventDefault()
          const fields = new FormData(event.currentTarget)
          const required = String(fields.get("required"))
          const dependent = String(fields.get("dependent"))
          if (required === dependent) {
            setError("Выберите два разных действия.")
            return
          }
          setError("")
          setRule({
            required_activity: required,
            dependent_activity: dependent,
          })
        }}
      >
        <label className="pm-field">
          Обязательное действие
          <select name="required" defaultValue="" required>
            <option value="" disabled>
              Выберите действие
            </option>
            {activities.map((activity) => (
              <option key={activity}>{activity}</option>
            ))}
          </select>
        </label>
        <label className="pm-field">
          Зависимое действие
          <select name="dependent" defaultValue="" required>
            <option value="" disabled>
              Выберите действие
            </option>
            {activities.map((activity) => (
              <option key={activity}>{activity}</option>
            ))}
          </select>
        </label>
        {error && (
          <p className="pm-inline-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="pm-btn pm-primary"
          disabled={activities.length < 2}
        >
          Проверить
        </button>
      </form>
      {check.isFetching && <output>Проверяем правило…</output>}
      {check.isError && (
        <Problem
          error={check.error}
          fallback="Не удалось проверить правило."
          retry={() => void check.refetch()}
        />
      )}
      {rule && check.data && (
        <div>
          <h3>
            «{rule.required_activity}» перед «{rule.dependent_activity}»
          </h3>
          <p>
            Нарушения в {number(check.data.violated_case_count)} из{" "}
            {number(check.data.evaluated_case_count)} проверенных экземпляров.
          </p>
          {check.data.evaluated_case_count === 0 && (
            <p>Зависимое действие отсутствует в текущем срезе.</p>
          )}
          <button
            type="button"
            className="pm-btn"
            disabled={!check.data.violated_case_count}
            onClick={() => openViolations(rule)}
          >
            Открыть экземпляры с нарушением
          </button>
        </div>
      )}
    </section>
  )
}
