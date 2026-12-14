import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { BoardExploreWidget, ExploreField } from "@/client"
import { duration, number, percent } from "../model"
import { exploreOperations, metricLabels } from "./catalog"
import {
  ExploreTable,
  resolvedDurationUnit,
  rowLabel,
  valueLabel,
} from "./ExploreDetails"
import { durationAmount, durationUnits } from "./format"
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
const dateLabel = new Intl.DateTimeFormat("ru", {
  dateStyle: "long",
  timeZone: "UTC",
})
const compactNumber = new Intl.NumberFormat("ru", {
  notation: "compact",
  maximumFractionDigits: 2,
})
const tickFontSize = 12

type Axes = { category: string; value: string }

function exploreAxes(widget: BoardExploreWidget, fields: ExploreField[]): Axes {
  const { field, group, operation = "count", source = "cases" } = widget.params
  const category =
    fields.find((item) => item.id === group?.field)?.label ??
    (group?.kind === "time" ? "Период" : "Группа")
  const measure = fields.find((item) => item.id === field)?.label
  const value =
    operation === "count"
      ? {
          cases: "Число экземпляров",
          events: "Число событий",
          transitions: "Число переходов",
          segments: "Число экземпляров с участком",
        }[source]
      : [exploreOperations[operation], measure].filter(Boolean).join(" · ")
  return { category, value }
}

function categoryTicks(
  points: Point[],
  left: number,
  right: number,
  x: (index: number) => number,
  measure: (label: string) => number,
) {
  const maxWidth = Math.min(140, (right - left) * 0.62)
  let previousEnd = left - 8
  return points.flatMap((point, index) => {
    let label = point.label
    if (measure(label) > maxWidth) {
      const characters = Array.from(label)
      let low = 0
      let high = characters.length
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        const shortened = `${characters.slice(0, middle).join("").trimEnd()}…`
        if (measure(shortened) <= maxWidth) low = middle
        else high = middle - 1
      }
      label = `${characters.slice(0, low).join("").trimEnd()}…`
    }
    const width = measure(label)
    const start = Math.max(left, Math.min(x(index) - width / 2, right - width))
    if (start < previousEnd + 8 || start + width > right) return []
    previousEnd = start + width
    return [{ index, label, center: start + width / 2 }]
  })
}

function TimeChart({
  points,
  line,
  axes,
  wholeNumbers = false,
  tickStep,
  format = number,
  formatTick = compactNumber.format,
  choose,
}: {
  points: Point[]
  line: boolean
  axes: Axes
  wholeNumbers?: boolean
  tickStep?: number | null
  format?: (value: number) => string
  formatTick?: (value: number) => string
  choose?: (key: string) => void
}) {
  const [active, setActive] = useState<number>()
  const plot = useRef<SVGSVGElement>(null)
  const valueAxis = useRef<SVGGElement>(null)
  const measurement = useRef<CanvasRenderingContext2D | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [valueLabelWidth, setValueLabelWidth] = useState(0)
  useEffect(() => {
    const element = plot.current
    if (!element) return
    const context = document.createElement("canvas").getContext("2d")
    if (context) {
      context.font = `${tickFontSize}px ${getComputedStyle(element).fontFamily}`
      measurement.current = context
    }
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const width = size.width || 216
  const height = size.height || 64
  const top = tickFontSize + 4
  const bottom = 20
  const plotHeight = Math.max(1, height - top - bottom)
  const measure = (label: string) =>
    measurement.current?.measureText(label).width ?? label.length * tickFontSize
  const max = points.reduce(
    (largest, point) => Math.max(largest, point.value ?? 0),
    0,
  )
  const min = points.reduce(
    (smallest, point) => Math.min(smallest, point.value ?? 0),
    0,
  )
  const intervals = Math.max(1, Math.min(4, Math.floor(plotHeight / 18)))
  const span = max - min
  const step = tickStep
    ? tickStep * Math.max(1, Math.ceil(span / tickStep / intervals))
    : wholeNumbers
      ? Math.max(1, Math.ceil(span / intervals))
      : span / intervals
  const grid = span
    ? Array.from(
        { length: (wholeNumbers ? Math.ceil(span / step) : intervals) + 1 },
        (_, index) => min + index * step,
      )
    : [0]
  const ceiling = Math.max(max, grid[grid.length - 1])
  const valueTicks = grid.map((value) => ({ value, label: formatTick(value) }))
  useLayoutEffect(() => {
    const axis = valueAxis.current
    if (!axis) return
    const measureValueLabels = () => {
      const labels = axis.querySelectorAll("text")
      const widths = Array.from(labels, (label) => label.getBBox().width)
      const labelWidth = Math.ceil(Math.max(0, ...widths))
      if (labelWidth !== valueLabelWidth) setValueLabelWidth(labelWidth)
    }
    measureValueLabels()
    document.fonts.addEventListener("loadingdone", measureValueLabels)
    return () =>
      document.fonts.removeEventListener("loadingdone", measureValueLabels)
  })

  const left = valueLabelWidth + 14
  const right = width - 8
  const plotWidth = Math.max(1, right - left)
  const baseline = top + plotHeight
  const slot = plotWidth / points.length
  const barWidth = Math.min(42, slot * 0.78)
  const x = (index: number) => left + slot * (index + 0.5)
  const y = (value: number) =>
    baseline - ((value - min) / (ceiling - min || 1)) * plotHeight
  const ticks = categoryTicks(points, left, right, x, measure)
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
    <figure className="pm-stat-chart pm-stat-cartesian" aria-label="Диаграмма">
      <div className="pm-stat-axis-title pm-stat-axis-value" title={axes.value}>
        {axes.value}
      </div>
      <svg
        ref={plot}
        viewBox={`0 0 ${width} ${height}`}
        className="pm-stat-plot"
        role="img"
        aria-label={`${line ? "Линейная" : "Столбчатая"} диаграмма. Точек: ${points.length}. ${axes.category} · ${axes.value}.`}
        fontSize={tickFontSize}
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
        <g ref={valueAxis}>
          {valueTicks.map(({ value, label }) => (
            <g key={value}>
              <line x1={left} x2={right} y1={y(value)} y2={y(value)} />
              <text
                x={left - 6}
                y={y(value)}
                dominantBaseline="middle"
                textAnchor="end"
              >
                {label}
              </text>
            </g>
          ))}
        </g>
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
        {ticks.map(({ index, label, center }) => (
          <g key={index}>
            <line x1={x(index)} x2={x(index)} y1={baseline} y2={baseline + 3} />
            <text
              className="pm-stat-category-tick"
              x={center}
              y={baseline + 15}
              textAnchor="middle"
            >
              {label}
            </text>
          </g>
        ))}
        {hovered && hovered.value !== null && active !== undefined && (
          <circle
            className="pm-stat-point"
            cx={x(active)}
            cy={y(hovered.value)}
            r={5}
          />
        )}
      </svg>
      <div
        className="pm-stat-axis-title pm-stat-axis-category"
        title={axes.category}
      >
        {axes.category}
      </div>
      {hovered && (
        <div className="pm-stat-tooltip" style={{ insetInlineStart: left }}>
          {hovered.detail ?? hovered.label} ·{" "}
          {hovered.value === null ? "—" : format(hovered.value)}
        </div>
      )}
    </figure>
  )
}

function Ranking({
  points,
  axes,
  format = number,
  choose,
}: {
  points: Point[]
  axes: Axes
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
    <figure className="pm-stat-chart" aria-label="Горизонтальные столбцы">
      <figcaption className="pm-stat-rank-label pm-stat-axis-title">
        <span title={axes.category}>{axes.category}</span>
        <span title={axes.value}>{axes.value}</span>
      </figcaption>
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
              <strong>
                {point.value === null ? "—" : format(point.value)}
              </strong>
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
    </figure>
  )
}

export function StatisticsChart({
  widget,
  result,
  fields = [],
  drill,
}: {
  widget: Widget
  result: WidgetResult
  fields?: ExploreField[]
  drill?: (key: string) => void
}) {
  let points: Point[] = []
  let axes: Axes = { category: "Группа", value: metricLabels.case_count }
  switch (result.type) {
    case "explore": {
      if (widget.type !== "explore") return null
      const data = result.data
      const axes = exploreAxes(widget, fields)
      const durationUnit = resolvedDurationUnit(data, widget.duration_unit)
      const binUnit =
        widget.params.group?.kind === "bins" &&
        fields.some(
          (field) => field.id === widget.params.group?.field && field.duration,
        )
          ? durationUnit
          : undefined
      if (binUnit) axes.category += `, ${durationUnits[binUnit].suffix}`
      if (data.unit === "seconds")
        axes.value += `, ${durationUnits[durationUnit].suffix}`
      if (data.unit === "share") axes.value += ", %"
      const format = (value: number) =>
        valueLabel(value, data.unit, durationUnit)
      if (!data.rows.length)
        return <p className="pm-stat-no-data">В этом срезе нет данных.</p>
      if (widget.display === "number") {
        const row = data.rows[0]
        return (
          <div className="pm-stat-kpi">
            {valueLabel(row.value, data.unit, durationUnit)}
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
            durationUnit={durationUnit}
            binUnit={binUnit}
            choose={drill ? (row) => drill(row.key) : undefined}
          />
        )
      const series = data.rows.map((row) => ({
        label: rowLabel(row, true, binUnit),
        key: row.key,
        drillable: row.case_count > 0,
        value: row.value,
        detail: `${rowLabel(row, false, binUnit)} · ${number(row.observation_count)} наблюдений · ${number(row.case_count)} экз.${data.unit === "share" ? ` · ${number(row.numerator_count ?? 0)} по условию` : ""}`,
      }))
      if (widget.display === "horizontal_bar")
        return (
          <Ranking points={series} axes={axes} format={format} choose={drill} />
        )
      return (
        <TimeChart
          points={series}
          line={widget.display === "line"}
          axes={axes}
          wholeNumbers={data.unit === "count"}
          tickStep={data.unit === "count" ? widget.count_tick_step : undefined}
          formatTick={
            data.unit === "seconds"
              ? (value) => durationAmount(value, durationUnit)
              : data.unit === "share"
                ? (value) => number(value * 100)
                : undefined
          }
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
    case "case_starts": {
      const interval = result.data.interval
      axes = {
        category: "Период запуска",
        value: "Число запущенных экземпляров",
      }
      points = result.data.points.map(({ period_start, case_count }) => {
        const date = new Date(period_start)
        return {
          label: (interval === "month" ? monthLabel : dayLabel).format(date),
          value: case_count,
          detail:
            interval === "month"
              ? monthLabel.format(date)
              : `${interval === "week" ? "Неделя с " : ""}${dateLabel.format(date)}`,
        }
      })
      break
    }
    case "case_duration_histogram":
      axes = { ...axes, category: "Длительность экземпляра" }
      points = result.data.bins.map(
        ({ from_seconds, to_seconds, case_count }) => ({
          label: duration(from_seconds),
          value: case_count,
          detail:
            from_seconds % 60 === 0 && to_seconds % 60 === 0
              ? `${duration(from_seconds)} — ${duration(to_seconds)}`
              : `${number(from_seconds)}–${number(to_seconds)} с`,
        }),
      )
      break
    case "activity_frequency":
      axes = { category: "Операция", value: metricLabels[result.data.measure] }
      points = result.data.items.map((row) => ({
        label: row.activity,
        value: row[result.data.measure],
        detail: `${row.activity} · ${number(row.event_count)} событий · ${number(row.case_count)} экземпляров`,
      }))
      break
    case "top_variants":
      axes = { ...axes, category: "Маршрут" }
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
      axes = {
        ...axes,
        category:
          widget.type === "case_attribute"
            ? widget.params.attribute
            : "Значение атрибута",
      }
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
    return (
      <TimeChart
        points={points}
        line={widget.display === "line"}
        axes={axes}
        wholeNumbers
        format={(value) => `${number(value)} экз.`}
      />
    )
  }
  return <Ranking points={points} axes={axes} />
}
