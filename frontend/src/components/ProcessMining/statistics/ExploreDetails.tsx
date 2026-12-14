import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import {
  type AnalysisFilters,
  type BoardExploreWidget,
  type ExploreData,
  type ExploreRow,
  LogsService,
} from "@/client"
import { Timeline } from "../Cases"
import { number, percent } from "../model"
import { DetailDrawer, Pager, Problem } from "../Shared"
import {
  automaticDurationUnit,
  type DurationUnit,
  durationAmount,
  durationUnits,
  type FixedDurationUnit,
  formatDuration,
} from "./format"
import { statisticsRequest } from "./state"

export function resolvedDurationUnit(
  data: ExploreData,
  unit: DurationUnit = "auto",
): FixedDurationUnit {
  if (unit !== "auto") return unit
  const max = data.rows.reduce(
    (highest, row) =>
      Math.max(
        highest,
        Math.abs(row.lower_bound ?? 0),
        Math.abs(row.upper_bound ?? 0),
        data.unit === "seconds" ? Math.abs(row.value ?? 0) : 0,
      ),
    0,
  )
  return automaticDurationUnit(max)
}

export function valueLabel(
  value: number | null,
  unit: ExploreData["unit"],
  durationUnit: FixedDurationUnit,
) {
  if (value === null) return "—"
  if (unit === "seconds") return formatDuration(value, durationUnit)
  if (unit === "share") return percent(value)
  return number(value)
}

function periodLabel(value: string) {
  const day = value.slice(0, 10).split("-").reverse().join(".")
  return `${day} ${value.slice(11, 19)} ${value.endsWith("Z") ? "UTC" : value.slice(-6)}`
}

export function rowLabel(
  row: ExploreRow,
  short = false,
  binUnit?: FixedDurationUnit,
) {
  if (binUnit && row.lower_bound != null && row.upper_bound != null) {
    const range = `${durationAmount(row.lower_bound, binUnit)}–${durationAmount(row.upper_bound, binUnit)}`
    return short ? range : `${range} ${durationUnits[binUnit].suffix}`
  }
  const start = row.period_start
  if (!start) return row.label
  if (!short) {
    return row.period_end
      ? `${periodLabel(start)} – ${periodLabel(row.period_end)}`
      : periodLabel(start)
  }
  const date = start.slice(5, 10).split("-").reverse().join(".")
  const time = start.slice(11, 19)
  return time === "00:00:00" ? date : time
}

export function ExploreTable({
  data,
  durationUnit,
  binUnit,
  choose,
}: {
  data: ExploreData
  durationUnit: FixedDurationUnit
  binUnit?: FixedDurationUnit
  choose?: (row: ExploreRow) => void
}) {
  return (
    <div className="pm-explore-table nowheel">
      <table>
        <thead>
          <tr>
            <th>Группа</th>
            <th>Значение</th>
            <th>Наблюдений</th>
            <th>Экземпляров</th>
            {data.unit === "share" && <th>По условию</th>}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.key}>
              <td>
                {choose && row.case_count > 0 ? (
                  <button
                    className="pm-btn pm-ghost"
                    type="button"
                    onClick={() => choose(row)}
                  >
                    {rowLabel(row, false, binUnit)}
                  </button>
                ) : (
                  rowLabel(row)
                )}
              </td>
              <td>{valueLabel(row.value, data.unit, durationUnit)}</td>
              <td>{number(row.observation_count)}</td>
              <td>{number(row.case_count)}</td>
              {data.unit === "share" && (
                <td>{number(row.numerator_count ?? 0)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ExploreDetails({
  logId,
  timezone,
  filters,
  widget,
  data,
  durationBins,
  initialKey,
  close,
}: {
  logId: string
  timezone: string
  filters: AnalysisFilters
  widget: BoardExploreWidget
  data: ExploreData
  durationBins: boolean
  initialKey?: string
  close: () => void
}) {
  const durationUnit = resolvedDurationUnit(data, widget.duration_unit)
  const binUnit = durationBins ? durationUnit : undefined
  const [selected, setSelected] = useState(() =>
    data.rows.find((row) => row.key === initialKey),
  )
  const [caseId, setCaseId] = useState<string>()
  const [page, setPage] = useState(1)
  const result = useQuery({
    queryKey: [
      "statistics-drill",
      logId,
      widget.params,
      filters,
      selected?.key,
      page,
    ],
    enabled: !!selected && !caseId,
    retry: false,
    queryFn: ({ signal }) =>
      statisticsRequest(
        LogsService.drillStatistics({
          logId,
          requestBody: {
            filters,
            chart: widget.params,
            key: selected?.key ?? "",
            page,
          },
        }),
        signal,
      ),
  })
  if (caseId)
    return (
      <Timeline
        logId={logId}
        caseId={caseId}
        timezone={timezone}
        transition={undefined}
        close={() => setCaseId(undefined)}
      />
    )
  return (
    <DetailDrawer
      title={selected ? "Экземпляры из выборки" : "Данные карточки"}
      onClose={close}
    >
      <div className="pm pm-stat-dialog pm-explore-details">
        {selected ? (
          <>
            <button
              type="button"
              className="pm-btn"
              onClick={() => setSelected(undefined)}
            >
              К данным карточки
            </button>
            <p>{rowLabel(selected, false, binUnit)}</p>
            {result.isError && (
              <Problem
                error={result.error}
                fallback="Не удалось загрузить экземпляры."
                retry={() => result.refetch()}
              />
            )}
            {result.isPending && <output>Загружаем экземпляры…</output>}
            {result.data && (
              <>
                <div className="pm-stat-catalog">
                  {result.data.items.map((id) => (
                    <button
                      type="button"
                      className="pm-btn"
                      key={id}
                      onClick={() => setCaseId(id)}
                    >
                      {id}
                    </button>
                  ))}
                </div>
                {result.data.total > 0 && (
                  <Pager
                    page={page}
                    size={result.data.page_size}
                    total={result.data.total}
                    onPage={setPage}
                  />
                )}
              </>
            )}
          </>
        ) : (
          <ExploreTable
            data={data}
            durationUnit={durationUnit}
            binUnit={binUnit}
            choose={(row) => {
              setSelected(row)
              setPage(1)
            }}
          />
        )}
      </div>
    </DetailDrawer>
  )
}
