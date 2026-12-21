import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useId, useState } from "react"
import { FiArrowRight, FiFileText, FiUpload } from "react-icons/fi"
import { LogsService } from "@/client"
import { formatDate, number } from "@/components/ProcessMining/model"
import { MiningHeader, Pager, Problem } from "@/components/ProcessMining/Shared"

const PAGE_SIZE = 20

export const Route = createFileRoute("/_layout/logs/")({ component: EventLogs })

function EventLogs() {
  const labelId = useId()
  const [page, setPage] = useState(1)
  const logs = useQuery({
    queryKey: ["logs", page],
    queryFn: () => LogsService.listLogs({ page, pageSize: PAGE_SIZE }),
  })

  return (
    <div className="pm">
      <MiningHeader />
      <main className="pm-page">
        <div className="pm-page-heading">
          <div>
            <h1>Журналы событий</h1>
            <p>
              Загружайте таблицы и возвращайтесь к анализу сохранённых
              процессов.
            </p>
          </div>
          <Link viewTransition className="pm-btn pm-primary" to="/import">
            <FiUpload aria-hidden />
            Импортировать журнал
          </Link>
        </div>
        <section className="pm-card pm-journals" aria-labelledby={labelId}>
          <div className="pm-section-heading">
            <h2 id={labelId}>Сохранённые журналы</h2>
            {logs.data && (
              <span className="pm-badge">Всего {number(logs.data.total)}</span>
            )}
          </div>
          {logs.isError && (
            <Problem
              error={logs.error}
              fallback="Не удалось загрузить журналы."
              retry={() => logs.refetch()}
            />
          )}
          {logs.isPending && <output>Загрузка журналов…</output>}
          {logs.data?.total === 0 && (
            <div className="pm-empty">
              <FiFileText aria-hidden />
              <strong>Журналов пока нет.</strong>
              <p>Импортируйте CSV или XLSX, чтобы построить первую карту.</p>
            </div>
          )}
          {!!logs.data?.items.length && (
            <>
              <div className="pm-table-wrap">
                <table className="pm-table pm-records">
                  <thead>
                    <tr>
                      <th>Журнал</th>
                      <th>События</th>
                      <th>Экземпляры</th>
                      <th>Период наблюдения</th>
                      <th>Загружен</th>
                      <th>Часовой пояс</th>
                      <th>
                        <span className="pm-sr-only">Действия</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.data.items.map((log) => (
                      <tr key={log.log_id}>
                        <td>
                          <div className="pm-document">
                            <FiFileText aria-hidden />
                            <div>
                              <strong>{log.file_name}</strong>
                              <small>
                                {log.sheet_name
                                  ? `XLSX · ${log.sheet_name}`
                                  : "CSV"}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td data-label="События">{number(log.event_count)}</td>
                        <td data-label="Экземпляры">
                          {number(log.case_count)}
                        </td>
                        <td data-label="Период">
                          {formatDate(log.first_event_at, log.timezone)}
                          {log.last_event_at &&
                            ` – ${formatDate(log.last_event_at, log.timezone)}`}
                        </td>
                        <td data-label="Загружен">
                          {formatDate(log.created_at, log.timezone)}
                        </td>
                        <td data-label="Часовой пояс">{log.timezone}</td>
                        <td>
                          <Link
                            viewTransition
                            className="pm-btn pm-soft"
                            to="/logs/$logId"
                            params={{ logId: log.log_id }}
                          >
                            Открыть <FiArrowRight />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {logs.data.total > PAGE_SIZE && (
                <Pager
                  page={page}
                  size={PAGE_SIZE}
                  total={logs.data.total}
                  onPage={setPage}
                />
              )}
            </>
          )}
        </section>
      </main>
    </div>
  )
}
