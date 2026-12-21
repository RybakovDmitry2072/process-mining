import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import type { BoardExploreWidget, ExploreField, ExploreRow } from "@/client"
import { duration, number, percent } from "../model"
import { exploreOperations, metricLabels } from "./catalog"
import {
  ExploreTable,
  resolvedDurationUnit,
  rowLabel,
  valueLabel,
} from "./ExploreDetails"
import { durationUnits, type FixedDurationUnit } from "./format"
import { MetricValue } from "./MetricValue"
import type { Widget, WidgetResult } from "./state"

type Point = {
  label: string
  value: number | null
  detail?: string
  context?: string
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
const smallNumber = new Intl.NumberFormat("ru", { maximumSignificantDigits: 3 })
function tickNumber(value: number) {
  return Math.abs(value) < 0.1
    ? smallNumber.format(value)
    : compactNumber.format(value)
}
const tickFontSize = 12

// Prefer legible scales while keeping custom count steps and a true zero.
function scaleTicks(
  min: number,
  max: number,
  intervals: number,
  whole: boolean,
  custom?: number | null,
) {
  const span = max - min
  if (!span) return [0]
  const target = span / intervals
  const magnitude = 10 ** Math.floor(Math.log10(target))
  const nearest =
    [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * magnitude >= target) ??
    10
  const step = custom
    ? custom * Math.ceil(target / custom)
    : whole
      ? Math.max(1, Math.ceil(nearest * magnitude))
      : nearest * magnitude
  const start = Math.floor(min / step)
  return Array.from(
    { length: Math.ceil(max / step) - start + 1 },
    (_, i) => (start + i) * step,
  )
}

function observations(count: number, cases: number) {
  return count === cases
    ? `${number(cases)} экз.`
    : `Наблюдений ${number(count)} · Экземпляров ${number(cases)}`
}
const binTick = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 })

function pointLabel(row: ExploreRow, unit?: FixedDurationUnit) {
  const { lower_bound: low, upper_bound: high } = row
  if (
    unit &&
    low != null &&
    high != null &&
    high - low >= durationUnits[unit].seconds * 0.01
  ) {
    return [low, high]
      .map((value) => binTick.format(value / durationUnits[unit].seconds))
      .join("–")
  }
  return rowLabel(row, true, unit)
}

function pointDetail(row: ExploreRow, unit?: FixedDurationUnit) {
  const { period_start: start, period_end: end } = row
  if (
    start &&
    end &&
    start.slice(11, 19) === "00:00:00" &&
    end.slice(11, 19) === "00:00:00"
  ) {
    const first = new Date(start.slice(0, 10))
    const last = new Date(Date.parse(end.slice(0, 10)) - 86400000)
    if (first.getTime() === last.getTime()) return dateLabel.format(first)
    if (last > first)
      return `${dateLabel.format(first)} – ${dateLabel.format(last)}`
  }
  return rowLabel(row, false, unit)
}

function barPath(x: number, base: number, tip: number, width: number) {
  const radius = Math.min(5, width / 4, Math.abs(tip - base))
  const shoulder = tip + Math.sign(base - tip) * radius
  const left = x - width / 2
  const right = x + width / 2
  return `M${left} ${base}V${shoulder}Q${left} ${tip} ${left + radius} ${tip}H${right - radius}Q${right} ${tip} ${right} ${shoulder}V${base}Z`
}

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
  const maxWidth = Math.min(140, Math.max(12, (right - left) * 0.62))
  const widest = points.reduce(
    (width, point) => Math.max(width, Math.min(maxWidth, measure(point.label))),
    0,
  )
  const stride = Math.max(
    1,
    Math.ceil(((widest + 10) * points.length) / Math.max(1, right - left)),
  )
  let previousEnd = left - 8
  return points.flatMap((point, index) => {
    if (index % stride) return []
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
  formatTick = tickNumber,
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
  const pointerStart = useRef<{ x: number; y: number } | null>(null)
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
      context.font = `${getComputedStyle(element).fontWeight} ${tickFontSize}px ${getComputedStyle(element).fontFamily}`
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
  const top = height < 68 ? 8 : tickFontSize + 4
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
  const intervals = Math.max(1, Math.min(5, Math.floor(plotHeight / 26)))
  const grid = scaleTicks(min, max, intervals, wholeNumbers, tickStep)
  const ceiling = grid[grid.length - 1]
  const floor = grid[0]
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
  const barWidth = Math.min(52, slot * 0.8)
  const x = (index: number) => left + slot * (index + 0.5)
  const y = (value: number) =>
    baseline - ((value - floor) / (ceiling - floor || 1)) * plotHeight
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

  const linePath = line
    ? points
        .map((point, index) => {
          if (point.value === null) return ""
          const command =
            index === 0 || points[index - 1].value === null ? "M" : "L"
          return `${command}${x(index)} ${y(point.value)}`
        })
        .join(" ")
    : ""
  const shade =
    line &&
    min >= 0 &&
    points.length > 1 &&
    points.every((point) => point.value != null)
  const barLabels =
    !line &&
    plotHeight > 90 &&
    slot > 30 &&
    points.every(
      ({ value }) => value == null || measure(formatTick(value)) + 8 < slot,
    )
  const tooltip =
    hovered &&
    `${hovered.detail ?? hovered.label} · ${hovered.value === null ? "—" : format(hovered.value)}`
  return (
    <figure className="pm-stat-chart pm-stat-cartesian" aria-label="Диаграмма">
      <div className="pm-stat-axis-title pm-stat-axis-value" title={axes.value}>
        {axes.value}
      </div>
      <svg
        ref={plot}
        viewBox={`0 0 ${width} ${height}`}
        className="pm-stat-plot"
        data-drill={!!(choose && hovered?.drillable)}
        role="img"
        aria-label={`${line ? "Линейная" : "Столбчатая"} диаграмма. Точек: ${points.length}. ${axes.category} · ${axes.value}.`}
        fontSize={tickFontSize}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: chart points support arrow navigation and Enter to open details.
        tabIndex={0}
        aria-description={
          tooltip ?? "Стрелки влево и вправо для просмотра значений"
        }
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setActive(0)
        }}
        onBlur={() => setActive(undefined)}
        onKeyDown={(event) => {
          if (event.key === "Home") setActive(0)
          else if (event.key === "End") setActive(points.length - 1)
          else if (event.key === "ArrowRight")
            setActive(Math.min(points.length - 1, (active ?? -1) + 1))
          else if (event.key === "ArrowLeft")
            setActive(Math.max(0, (active ?? points.length) - 1))
          else if (event.key === "Escape") setActive(undefined)
          else if (event.key === "Enter" && hovered?.drillable && hovered.key)
            choose?.(hovered.key)
          else return
          event.preventDefault()
          event.stopPropagation()
        }}
        onPointerDown={(event) => {
          pointerStart.current = { x: event.clientX, y: event.clientY }
        }}
        onPointerCancel={() => {
          pointerStart.current = null
          setActive(undefined)
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "touch") return
          setActive(
            pointAt(event.currentTarget.getBoundingClientRect(), event.clientX),
          )
        }}
        onPointerUp={(event) => {
          const start = pointerStart.current
          pointerStart.current = null
          if (
            !start ||
            Math.hypot(start.x - event.clientX, start.y - event.clientY) > 6
          )
            return
          const index = pointAt(
            event.currentTarget.getBoundingClientRect(),
            event.clientX,
          )
          const point = index === undefined ? undefined : points[index]
          setActive(index)
          if (
            point?.drillable &&
            point.key &&
            (event.pointerType !== "touch" || index === active)
          )
            choose?.(point.key)
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") setActive(undefined)
        }}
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
        {hovered && active !== undefined && (
          <rect
            className="pm-stat-highlight"
            x={x(active) - slot / 2}
            y={top}
            width={slot}
            height={plotHeight}
            rx={4}
          />
        )}
        {size.width > 0 &&
          size.height > 0 &&
          valueLabelWidth > 0 &&
          (line ? (
            <g className="pm-stat-series-line">
              {shade && (
                <path
                  className="pm-stat-area"
                  d={`${linePath} L${x(points.length - 1)} ${y(0)} H${x(0)} Z`}
                />
              )}
              <path d={linePath} />
              {points.map((point, index) =>
                point.value === null ||
                (slot < 22 &&
                  (points[index - 1]?.value != null ||
                    points[index + 1]?.value != null)) ? null : (
                  <circle
                    key={point.key ?? `${index}-${point.label}`}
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
              style={{ transformOrigin: `0 ${y(0)}px` }}
              d={points
                .map((point, index) =>
                  point.value === null
                    ? ""
                    : barPath(x(index), y(0), y(point.value), barWidth),
                )
                .join("")}
            />
          ))}
        {barLabels && (
          <g className="pm-stat-bar-labels">
            {points.map(({ key, value }, index) =>
              value === null || value < 0 ? null : (
                <text
                  key={key ?? index}
                  x={x(index)}
                  y={y(value) - 6}
                  textAnchor="middle"
                >
                  {formatTick(value)}
                </text>
              ),
            )}
          </g>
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
        {line && hovered && hovered.value !== null && active !== undefined && (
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
      {tooltip && hovered && active !== undefined && (
        <div
          className="pm-stat-tooltip"
          data-left={active >= points.length / 2}
        >
          <span>{hovered.detail ?? hovered.label}</span>
          <strong>
            {axes.value}{" "}
            <b>{hovered.value == null ? "—" : format(hovered.value)}</b>
          </strong>
          {hovered.context && <small>{hovered.context}</small>}
          {choose && hovered.drillable && (
            <small className="pm-stat-touch-hint">
              Ещё одно нажатие откроет экземпляры
            </small>
          )}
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
  const longLabels = points.some((point) => point.label.length > 28)
  const signed = points.some((point) => (point.value ?? 0) < 0)
  return (
    <figure
      className="pm-stat-chart"
      data-long={longLabels}
      aria-label="Горизонтальные столбцы"
    >
      <figcaption className="pm-stat-rank-label pm-stat-axis-title">
        <span title={axes.category}>{axes.category}</span>
        <span title={axes.value}>{axes.value}</span>
      </figcaption>
      <ul className="pm-stat-ranking nowheel">
        {points.map((point, index) => (
          <li
            key={point.key ?? index}
            title={[point.detail ?? point.label, point.context]
              .filter(Boolean)
              .join(" · ")}
          >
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
                style={
                  {
                    "--fraction": (point.value ?? 0) / max,
                  } as CSSProperties
                }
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
        const description =
          data.unit === "share"
            ? `${number(row.numerator_count ?? 0)} из ${number(row.case_count)} экз.`
            : widget.params.filters?.length ||
                widget.params.source === "segments"
              ? observations(row.observation_count, row.case_count)
              : undefined
        return (
          <MetricValue
            key={data.unit}
            value={row.value}
            format={format}
            description={description}
          />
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
        label: pointLabel(row, binUnit),
        key: row.key,
        drillable: row.case_count > 0,
        value: row.value,
        detail: pointDetail(row, binUnit),
        context:
          data.unit === "share"
            ? `${number(row.numerator_count ?? 0)} из ${number(row.case_count)} экз.`
            : data.unit === "count" && row.value === row.observation_count
              ? row.value === row.case_count
                ? undefined
                : `${number(row.case_count)} экз.`
              : observations(row.observation_count, row.case_count),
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
              ? (value) =>
                  tickNumber(value / durationUnits[durationUnit].seconds)
              : data.unit === "share"
                ? (value) => tickNumber(value * 100)
                : undefined
          }
          format={format}
          choose={drill}
        />
      )
    }
    case "kpi":
      return (
        <MetricValue
          key={result.data.metric}
          value={result.data.value}
          format={result.data.unit === "seconds" ? duration : number}
        />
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
