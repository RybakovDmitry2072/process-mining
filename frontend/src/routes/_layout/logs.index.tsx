import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useId, useState } from "react"
import { FiArrowRight } from "react-icons/fi"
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
          <Link className="pm-btn pm-primary" to="/import">
            Импортировать журнал
          </Link>
        </div>
        <section className="pm-card" aria-labelledby={labelId}>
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
          {logs.data?.total === 0 && <p>Журналов пока нет.</p>}
          {!!logs.data?.items.length && (
            <>
              <div className="pm-table-wrap">
                <table className="pm-table">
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
                          <strong>{log.file_name}</strong>
                          <small>
                            {log.sheet_name
                              ? `XLSX · ${log.sheet_name}`
                              : "CSV"}
                          </small>
                        </td>
                        <td>{number(log.event_count)}</td>
                        <td>{number(log.case_count)}</td>
                        <td>
                          {formatDate(log.first_event_at, log.timezone)}
                          {log.last_event_at &&
                            ` – ${formatDate(log.last_event_at, log.timezone)}`}
                        </td>
                        <td>{formatDate(log.created_at, log.timezone)}</td>
                        <td>{log.timezone}</td>
                        <td>
                          <Link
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
