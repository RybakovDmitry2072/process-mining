import { useQuery } from "@tanstack/react-query"
import { useId } from "react"
import { FiArrowRight, FiX } from "react-icons/fi"
import {
  type AnalysisFilters,
  LogsService,
  type PrecedenceRule,
  type TransitionFilter,
} from "@/client"
import { duration, formatDate, number } from "./model"
import { DetailDrawer, Pager, Problem } from "./Shared"

const PAGE_SIZE = 20

interface CasesProps {
  logId: string
  page: number
  setPage: (page: number) => void
  filters: AnalysisFilters
  timezone: string
  transition: TransitionFilter | undefined
  precedence?: PrecedenceRule
  clearTransition: () => void
  openCase: (id: string) => void
}

export function Cases({
  logId,
  page,
  setPage,
  filters,
  timezone,
  transition,
  precedence,
  clearTransition,
  openCase,
}: CasesProps) {
  const labelId = useId()
  const request = {
    filters: {
      ...filters,
      ...(transition && { transition }),
      ...(precedence && { precedence_violation: precedence }),
    },
    page,
    page_size: PAGE_SIZE,
  }
  const cases = useQuery({
    queryKey: ["log-cases", logId, request],
    queryFn: () => LogsService.searchCases({ logId, requestBody: request }),
    staleTime: Infinity,
  })
  return (
    <main className="pm-page pm-cases-page">
      {transition && (
        <button
          type="button"
          className="pm-btn pm-soft pm-transition-chip"
          onClick={clearTransition}
        >
          Переход {transition.from_activity} → {transition.to_activity}
          {transition.exceeds_seconds != null &&
            ` · дольше ${duration(transition.exceeds_seconds)}`}{" "}
          <FiX aria-hidden />
        </button>
      )}
      {precedence && (
        <button
          type="button"
          className="pm-btn pm-soft pm-transition-chip"
          onClick={clearTransition}
        >
          Нарушение · «{precedence.required_activity}» перед «
          {precedence.dependent_activity}» <FiX aria-hidden />
        </button>
      )}
      <section className="pm-card" aria-labelledby={labelId}>
        <div className="pm-section-heading">
          <h2 id={labelId}>Экземпляры процесса</h2>
          {cases.data && (
            <span className="pm-badge">Всего {number(cases.data.total)}</span>
          )}
        </div>
        {cases.isError && (
          <Problem
            error={cases.error}
            fallback="Не удалось загрузить экземпляры."
            retry={() => cases.refetch()}
          />
        )}
        {cases.isPending && <output>Загружаем экземпляры…</output>}
        {cases.data?.total === 0 && <p>В этом срезе нет экземпляров.</p>}
        {!!cases.data?.items.length && (
          <>
            <div className="pm-table-wrap">
              <table className="pm-table pm-records">
                <thead>
                  <tr>
                    <th>Экземпляр</th>
                    <th>События</th>
                    <th>Первое событие</th>
                    <th>Последнее событие</th>
                    <th>Наблюдаемый интервал</th>
                    <th>
                      <span className="pm-sr-only">Действия</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {cases.data.items.map((item) => (
                    <tr key={item.case_id}>
                      <td>{item.case_id}</td>
                      <td data-label="События">{number(item.event_count)}</td>
                      <td data-label="Первое событие">
                        {formatDate(item.first_event_at, timezone, true)}
                      </td>
                      <td data-label="Последнее событие">
                        {formatDate(item.last_event_at, timezone, true)}
                      </td>
                      <td data-label="Интервал">
                        {duration(item.observed_duration_seconds)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="pm-btn pm-ghost"
                          onClick={() => openCase(item.case_id)}
                        >
                          Открыть <FiArrowRight />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              page={page}
              size={cases.data.page_size}
              total={cases.data.total}
              onPage={setPage}
            />
          </>
        )}
      </section>
    </main>
  )
}

export function Timeline({
  logId,
  caseId,
  timezone,
  transition,
  precedence,
  close,
}: {
  logId: string
  caseId: string
  timezone: string
  transition: TransitionFilter | undefined
  precedence?: PrecedenceRule
  close: () => void
}) {
  const timeline = useQuery({
    queryKey: ["case-timeline", logId, caseId],
    queryFn: () => LogsService.getCaseTimeline({ logId, caseId }),
    staleTime: Infinity,
  })
  const firstRequiredIndex = precedence
    ? (timeline.data?.events.findIndex(
        ({ activity }) => activity === precedence.required_activity,
      ) ?? -1)
    : -1
  return (
    <DetailDrawer title={`Экземпляр ${caseId}`} onClose={close}>
      {timeline.isError && (
        <Problem
          error={timeline.error}
          fallback="Не удалось загрузить хронологию."
          retry={() => timeline.refetch()}
        />
      )}
      {timeline.isPending && <output>Загружаем хронологию…</output>}
      {timeline.data && (
        <>
          <p className="pm-hint">{timezone}</p>
          <div className="pm-inline pm-case-badges">
            <span className="pm-badge pm-soft">
              Событий {number(timeline.data.events.length)}
            </span>
            {Object.entries(timeline.data.case_attributes ?? {}).map(
              ([name, value]) => (
                <span className="pm-badge" key={name}>
                  {name} · {String(value ?? "—")}
                </span>
              ),
            )}
          </div>
          <h2>Хронология событий</h2>
          <ol className="pm-events">
            {timeline.data.events.map((event, index, events) => (
              <li
                key={event.source_row}
                data-transition={
                  transition?.from_activity === events[index - 1]?.activity &&
                  transition?.to_activity === event.activity
                }
              >
                <span>{formatDate(event.occurred_at, timezone, true)}</span>
                <strong>{event.activity}</strong>
                {precedence?.dependent_activity === event.activity &&
                  (firstRequiredIndex === -1 || index < firstRequiredIndex) && (
                    <span className="pm-inline-error">
                      Нарушение · «{precedence.required_activity}» ранее
                      отсутствует
                    </span>
                  )}
                <span>Строка {event.source_row}</span>
                {event.attributes &&
                  Object.keys(event.attributes).length > 0 && (
                    <dl>
                      {Object.entries(event.attributes).map(([name, value]) => (
                        <div key={name}>
                          <dt>{name}</dt>
                          <dd>{String(value ?? "—")}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
              </li>
            ))}
          </ol>
        </>
      )}
    </DetailDrawer>
  )
}
