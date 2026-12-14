import type { CatalogWidget, Layout } from "@/client"
import { groupInterval, intervalLabel } from "./interval"
import type { Widget } from "./state"

export const widgetLabels: Record<
  Exclude<Widget["type"], "explore">,
  string
> = {
  kpi: "Показатель",
  case_starts: "Динамика запусков",
  case_duration_histogram: "Распределение длительности",
  activity_frequency: "Частота операций",
  top_variants: "Топ маршрутов",
  case_attribute: "Разрез по атрибуту",
}

export const metricLabels = {
  case_count: "Число экземпляров",
  event_count: "Число событий",
  variant_count: "Число маршрутов",
  median_duration: "Медианная длительность",
}

export const exploreOperations = {
  count: "Число наблюдений",
  distinct_cases: "Число уникальных экземпляров",
  distinct_routes: "Число маршрутов",
  sum: "Сумма",
  mean: "Среднее",
  median: "Медиана",
  p90: "90-й перцентиль (P90)",
  case_rate: "Доля экземпляров по условию",
}

export const intervalLabels = {
  day: "По дням",
  week: "По неделям",
  month: "По месяцам",
}

export function widgetTitle(widget: Widget) {
  if (widget.type === "explore") return widget.title ?? "Мой график"
  if (widget.type === "kpi")
    return metricLabels[widget.params?.metric ?? "case_count"]
  if (widget.type === "case_attribute") return widget.params.attribute
  return widgetLabels[widget.type]
}

export function widgetSubtitle(widget: Widget, timezone = "UTC") {
  if (widget.type === "explore") {
    const {
      from_at: from,
      to_at: to,
      group,
      route_segment: segment,
    } = widget.params
    const interval = group?.kind === "time" ? groupInterval(group) : undefined
    const step = interval ? `Шаг ${intervalLabel(interval)}` : ""
    const route = segment
      ? `${segment.from_activity} → ${segment.to_activity}`
      : ""
    if (!from && !to) return [route, step].filter(Boolean).join(" · ")
    const dateTime = new Intl.DateTimeFormat("ru", {
      timeZone: timezone,
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    })
    const start = from && `с ${dateTime.format(new Date(from))}`
    const end = to && `до ${dateTime.format(new Date(to))}`
    return [route, [start, end].filter(Boolean).join(" "), step]
      .filter(Boolean)
      .join(" · ")
  }
  if (widget.type === "case_starts")
    return intervalLabels[widget.params?.interval ?? "week"]
  if (widget.type === "activity_frequency") {
    return metricLabels[widget.params?.measure ?? "event_count"]
  }
}

export function newWidget(
  option: CatalogWidget,
  layout: Layout,
): Widget | undefined {
  const base = { id: crypto.randomUUID(), layout }
  switch (option.type) {
    case "kpi":
      return { ...base, type: option.type, params: { metric: "case_count" } }
    case "case_starts":
      return {
        ...base,
        type: option.type,
        display: "bar",
        params: { interval: "week" },
      }
    case "case_duration_histogram":
      return { ...base, type: option.type, params: { bins: 10 } }
    case "activity_frequency":
      return {
        ...base,
        type: option.type,
        params: { limit: 10, measure: "event_count" },
      }
    case "top_variants":
      return { ...base, type: option.type, params: { limit: 10 } }
    case "case_attribute": {
      const attribute = option.params?.attribute?.values?.[0]
      if (attribute)
        return { ...base, type: option.type, params: { attribute } }
    }
  }
}

export function overviewWidgets(
  options: CatalogWidget[],
  origin: { x: number; y: number },
  viewWidth: number,
): Widget[] {
  const kpi = options.find((option) => option.type === "kpi")
  const distribution = options.find(
    (option) => option.type === "case_duration_histogram",
  )
  if (!kpi || !distribution) return []
  const gap = 16
  const sideBySide = viewWidth >= 560
  const width = Math.max(
    240,
    Math.min(344, sideBySide ? (viewWidth - gap) / 2 : viewWidth),
  )
  const height = 176
  const count = newWidget(kpi, { ...origin, width, height })
  const median = newWidget(kpi, {
    x: origin.x + (sideBySide ? width + gap : 0),
    y: origin.y + (sideBySide ? 0 : height + gap),
    width,
    height,
  })
  const histogram = newWidget(distribution, {
    x: origin.x,
    y: origin.y + (sideBySide ? 1 : 2) * (height + gap),
    width: sideBySide ? width * 2 + gap : width,
    height: 306,
  })
  if (!count || median?.type !== "kpi" || !histogram) return []
  return [
    count,
    { ...median, params: { metric: "median_duration" } },
    histogram,
  ]
}
