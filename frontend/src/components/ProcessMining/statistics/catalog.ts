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
    const step = interval
      ? interval.amount === 1 &&
        (interval.unit === "day" ||
          interval.unit === "week" ||
          interval.unit === "month")
        ? intervalLabels[interval.unit]
        : `Шаг ${intervalLabel(interval)}`
      : ""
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
  maxWidgets: number,
  spanDays = 90,
) {
  const catalog = new Map(options.map((option) => [option.type, option]))
  const kpi = catalog.get("kpi")
  const distribution = catalog.get("case_duration_histogram")
  if (!kpi || !distribution || maxWidgets < 3) return []
  const metrics = kpi.params?.metric?.values
  const extended =
    maxWidgets >= 8 &&
    catalog.has("case_starts") &&
    catalog.has("activity_frequency") &&
    catalog.has("top_variants") &&
    (!metrics ||
      Object.keys(metricLabels).every((metric) => metrics.includes(metric)))
  const layout = { x: 0, y: 0, width: 320, height: 128 }
  const metricKeys = extended
    ? (Object.keys(metricLabels) as (keyof typeof metricLabels)[])
    : (["case_count", "median_duration"] as const)
  const cards: Widget[] = metricKeys.map((metric) => ({
    id: crypto.randomUUID(),
    type: "kpi",
    params: { metric },
    layout,
  }))
  const charts: CatalogWidget["type"][] = extended
    ? [
        "case_starts",
        "case_duration_histogram",
        "activity_frequency",
        "top_variants",
      ]
    : ["case_duration_histogram"]
  charts.forEach((type) => {
    const option = catalog.get(type)
    if (!option) return
    const widget = newWidget(option, layout)
    if (!widget) return
    if (widget.type === "case_starts" && option.displays.includes("line")) {
      widget.display = "line"
      widget.params = {
        interval: spanDays <= 45 ? "day" : spanDays <= 365 ? "week" : "month",
      }
    }
    cards.push(widget)
  })
  return cards
}
