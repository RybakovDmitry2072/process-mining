import { FiAlertCircle, FiCheck, FiClock } from "react-icons/fi"
import type { ImportJobResponse } from "@/client"

const stages = [
  ["reading", "Читаем файл", "Строк"],
  ["validating", "Проверяем данные", "Проверок"],
  ["saving", "Сохраняем журнал", "Записей"],
] as const

export function ImportProgress({
  job,
  pending = false,
}: {
  job?: ImportJobResponse
  pending?: boolean
}) {
  const phase = stages.findIndex(([stage]) => stage === job?.stage)
  const status = job?.status ?? (pending ? "queued" : "ready")
  const result = status === "completed" ? job?.result : undefined

  return (
    <section className="pm-import-progress" aria-label="Прогресс импорта">
      <div className="pm-import-progress-heading">
        <h2>Ход импорта</h2>
        <output className="pm-import-progress-status" data-status={status}>
          {status === "ready" && "Готов к запуску"}
          {status === "queued" && "В очереди"}
          {status === "running" && "Выполняется"}
          {status === "failed" && "Импорт остановлен"}
          {status === "completed" && "Завершён"}
        </output>
      </div>
      <ol className="pm-import-progress-stages">
        {stages.map(([stage, label, unit], index) => {
          const { done = 0, total } = job?.progress?.[stage] ?? {}
          const completed = status === "completed" || index < phase
          const failed = index === phase && status === "failed"
          const active = index === phase && status === "running"
          const indeterminate = active && !total
          const percent = completed
            ? 100
            : total
              ? Math.min(99, Math.floor((done / total) * 100))
              : 0
          const confirming = stage === "saving" && active && total === done
          const rowStatus = completed
            ? "done"
            : failed
              ? "failed"
              : active
                ? "active"
                : "waiting"

          return (
            <li
              className="pm-import-progress-stage"
              key={stage}
              data-state={rowStatus}
            >
              <span className="pm-import-progress-marker" aria-hidden>
                {completed ? (
                  <FiCheck />
                ) : failed ? (
                  <FiAlertCircle />
                ) : active ? (
                  <FiClock />
                ) : (
                  index + 1
                )}
              </span>
              <strong className="pm-import-progress-label">{label}</strong>
              <div
                aria-label={label}
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={indeterminate ? undefined : percent}
                className="pm-import-progress-track"
                data-failed={failed || undefined}
                data-indeterminate={indeterminate || undefined}
                role="progressbar"
              >
                <div
                  className="pm-import-progress-fill"
                  style={indeterminate ? undefined : { width: `${percent}%` }}
                />
              </div>
              <span className="pm-import-progress-value">
                {completed
                  ? "100%"
                  : failed
                    ? "Ошибка"
                    : confirming
                      ? "Подтверждаем запись…"
                      : active && total
                        ? `${percent}%`
                        : active && done
                          ? `${unit}: ${done.toLocaleString("ru-RU")}`
                          : active
                            ? "Выполняется…"
                            : "Ожидает"}
              </span>
            </li>
          )
        })}
      </ol>
      {result && (
        <div className="pm-import-success">
          <FiCheck aria-hidden />
          <div>
            <strong>Журнал готов</strong>
            <p>
              Событий {result.event_count.toLocaleString("ru-RU")} · Кейсов{" "}
              {result.case_count.toLocaleString("ru-RU")}
            </p>
          </div>
        </div>
      )}
    </section>
  )
}
