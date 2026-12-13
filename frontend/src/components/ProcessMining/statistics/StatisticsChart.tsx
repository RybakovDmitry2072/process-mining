import { useState } from "react"
import { duration, number, percent } from "../model"
import { ExploreTable, rowLabel, valueLabel } from "./ExploreDetails"
import type { Widget, WidgetResult } from "./state"

type Point = {
  label: string
  value: number | null
  detail?: string
  key?: string
  drillable?: boolean
}

const dayLabel = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
})
const monthLabel = new Intl.DateTimeFormat("ru", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})

function TimeChart({
  points,
  line,
  format = number,
  choose,
}: {
  points: Point[]
  line: boolean
  format?: (value: number) => string
  choose?: (key: string) => void
}) {
  const [active, setActive] = useState<number>()
  const max = points.reduce(
    (largest, point) => Math.max(largest, point.value ?? 0),
    0,
  )
  const min = points.reduce(
    (smallest, point) => Math.min(smallest, point.value ?? 0),
    0,
  )
  const span = max - min || 1
  const width = 560
  const height = 204
  const left = 54
  const top = 14
  const plotWidth = width - left - 12
  const plotHeight = height - top - 29
  const baseline = top + plotHeight
  const slot = plotWidth / points.length
  const barWidth = Math.min(42, slot * 0.78)
  const grid = [0, 1, 2, 3, 4]
  const x = (index: number) => left + slot * (index + 0.5)
  const y = (value: number) => baseline - ((value - min) / span) * plotHeight
  const tickEvery = Math.max(1, Math.ceil(points.length / 5))
  const hovered = active === undefined ? undefined : points[active]
  function pointAt(bounds: DOMRect, clientX: number) {
    const scale = Math.min(bounds.width / width, bounds.height / height)
    if (scale === 0) return undefined
    const offset = (bounds.width - width * scale) / 2
    const position = (clientX - bounds.left - offset) / scale
    const index = Math.floor((position - left) / slot)
    return index >= 0 && index < points.length ? index : undefined
  }

  return (
    <figure className="pm-stat-chart" aria-label="Диаграмма">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="pm-stat-plot"
        role="img"
        aria-label={`${line ? "Линейная" : "Столбчатая"} диаграмма. Точек: ${points.length}.`}
        onPointerMove={(event) => {
          setActive(
            pointAt(event.currentTarget.getBoundingClientRect(), event.clientX),
          )
        }}
        onPointerUp={(event) => {
          const index = pointAt(
            event.currentTarget.getBoundingClientRect(),
            event.clientX,
          )
          const point = index === undefined ? undefined : points[index]
          if (point?.drillable && point.key) choose?.(point.key)
        }}
        onPointerLeave={() => setActive(undefined)}
      >
        {grid.map((tick) => (
          <g key={tick}>
            <line
              x1={left}
              x2={width - 12}
              y1={y(min + (span * tick) / 4)}
              y2={y(min + (span * tick) / 4)}
            />
            <text
              x={left - 8}
              y={y(min + (span * tick) / 4)}
              dominantBaseline="middle"
              textAnchor="end"
            >
              {format(min + (span * tick) / 4)}
            </text>
          </g>
        ))}
        {line ? (
          <g className="pm-stat-series-line">
            <path
              d={points
                .map((point, index) => {
                  if (point.value === null) return ""
                  const command =
                    index === 0 || points[index - 1].value === null ? "M" : "L"
                  return `${command}${x(index)} ${y(point.value)}`
                })
                .join(" ")}
            />
            {points.length < 24 &&
              points.map((point, index) =>
                point.value === null ? null : (
                  <circle
                    key={point.key ?? point.detail ?? point.label}
                    cx={x(index)}
                    cy={y(point.value)}
                    r={3.5}
                  />
                ),
              )}
          </g>
        ) : (
          <path
            className="pm-stat-series-bars"
            d={points
              .map((point, index) => {
                const start = x(index) - barWidth / 2
                return point.value === null
                  ? ""
                  : `M${start} ${y(0)}V${y(point.value)}h${barWidth}V${y(0)}Z`
              })
              .join("")}
          />
        )}
        {points.map((point, index) =>
          index % tickEvery === 0 ? (
            <text
              key={point.key ?? point.detail ?? point.label}
              x={x(index)}
              y={height - 8}
              textAnchor="middle"
            >
              {point.label}
            </text>
          ) : null,
        )}
        {hovered && hovered.value !== null && active !== undefined && (
          <circle
            className="pm-stat-point"
            cx={x(active)}
            cy={y(hovered.value)}
            r={5}
          />
        )}
      </svg>
      {hovered && (
        <div className="pm-stat-tooltip">
          {hovered.detail ?? hovered.label} ·{" "}
          {hovered.value === null ? "—" : format(hovered.value)}
        </div>
      )}
    </figure>
  )
}

function Ranking({
  points,
  format = number,
  choose,
}: {
  points: Point[]
  format?: (value: number) => string
  choose?: (key: string) => void
}) {
  const max =
    points.reduce(
      (largest, point) => Math.max(largest, Math.abs(point.value ?? 0)),
      0,
    ) || 1
  const signed = points.some((point) => (point.value ?? 0) < 0)
  return (
    <ul className="pm-stat-ranking nowheel">
      {points.map((point, index) => (
        <li key={point.key ?? index} title={point.detail ?? point.label}>
          <div className="pm-stat-rank-label">
            {point.drillable && point.key && choose ? (
              <button
                type="button"
                className="pm-explore-rank-button"
                onClick={() => point.key && choose(point.key)}
              >
                {point.label}
              </button>
            ) : (
              <span>{point.label}</span>
            )}
            <strong>{point.value === null ? "—" : format(point.value)}</strong>
          </div>
          <div
            className="pm-stat-track"
            aria-hidden="true"
            data-signed={signed}
          >
            <span
              style={{
                width: `${(Math.abs(point.value ?? 0) / max) * (signed ? 50 : 100)}%`,
                marginInlineStart: `${signed ? 50 + (Math.min(point.value ?? 0, 0) / max) * 50 : 0}%`,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function StatisticsChart({
  widget,
  result,
  drill,
}: {
  widget: Widget
  result: WidgetResult
  drill?: (key: string) => void
}) {
  let points: Point[] = []
  switch (result.type) {
    case "explore": {
      const data = result.data
      const format = (value: number) => valueLabel(value, data.unit)
      if (!data.rows.length)
        return <p className="pm-stat-no-data">В этом срезе нет данных.</p>
      if (widget.display === "number") {
        const row = data.rows[0]
        return (
          <div className="pm-stat-kpi">
            {valueLabel(row.value, data.unit)}
            <small>
              {number(row.observation_count)} наблюдений ·{" "}
              {number(row.case_count)} экз.
            </small>
          </div>
        )
      }
      if (widget.display === "table")
        return (
          <ExploreTable
            data={data}
            choose={drill ? (row) => drill(row.key) : undefined}
          />
        )
      const series = data.rows.map((row) => ({
        label: rowLabel(row, true),
        key: row.key,
        drillable: row.case_count > 0,
        value: row.value,
        detail: `${rowLabel(row)} · ${number(row.observation_count)} наблюдений · ${number(row.case_count)} экз.${data.unit === "share" ? ` · ${number(row.numerator_count ?? 0)} по условию` : ""}`,
      }))
      if (widget.display === "horizontal_bar")
        return <Ranking points={series} format={format} choose={drill} />
      return (
        <TimeChart
          points={series}
          line={widget.display === "line"}
          format={format}
          choose={drill}
        />
      )
    }
    case "kpi":
      return (
        <div className="pm-stat-kpi">
          {result.data.value == null
            ? "—"
            : result.data.unit === "seconds"
              ? duration(result.data.value)
              : number(result.data.value)}
        </div>
      )
    case "case_starts":
      points = result.data.points.map(({ period_start, case_count }) => ({
        label: (result.data.interval === "month"
          ? monthLabel
          : dayLabel
        ).format(new Date(period_start)),
        value: case_count,
        detail: period_start,
      }))
      break
    case "case_duration_histogram":
      points = result.data.bins.map(
        ({ from_seconds, to_seconds, case_count }) => ({
          label: duration(from_seconds),
          value: case_count,
          detail: `${number(from_seconds)}–${number(to_seconds)} с`,
        }),
      )
      break
    case "activity_frequency":
      points = result.data.items.map((row) => ({
        label: row.activity,
        value: row[result.data.measure],
        detail: `${row.activity} · ${number(row.event_count)} событий · ${number(row.case_count)} экземпляров`,
      }))
      break
    case "top_variants":
      points = result.data.items.map((row) => {
        const label = row.activities.join(" → ")
        return {
          label,
          value: row.case_count,
          detail: `${label} · ${percent(row.case_share)}`,
        }
      })
      break
    case "case_attribute":
      points = result.data.items.map((row) => ({
        label: row.value == null ? "Не указано" : String(row.value),
        value: row.case_count,
      }))
      break
  }
  if (!points.length)
    return <p className="pm-stat-no-data">В этом срезе нет данных.</p>
  if (
    result.type === "case_starts" ||
    result.type === "case_duration_histogram"
  ) {
    return <TimeChart points={points} line={widget.display === "line"} />
  }
  return <Ranking points={points} />
}
