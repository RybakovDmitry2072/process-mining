import {
  FiActivity,
  FiBarChart2,
  FiClock,
  FiGrid,
  FiHash,
  FiLayers,
  FiList,
  FiMap,
  FiPieChart,
  FiShuffle,
  FiTrendingUp,
  FiZap,
} from "react-icons/fi"
import type { Widget } from "./state"

const icons = {
  case_count: FiLayers,
  event_count: FiZap,
  variant_count: FiShuffle,
  median_duration: FiClock,
  kpi: FiHash,
  case_starts: FiTrendingUp,
  case_duration_histogram: FiBarChart2,
  activity_frequency: FiActivity,
  top_variants: FiMap,
  case_attribute: FiPieChart,
  number: FiHash,
  line: FiTrendingUp,
  bar: FiBarChart2,
  histogram: FiBarChart2,
  horizontal_bar: FiList,
  table: FiGrid,
}

export function widgetKind(widget: Widget): keyof typeof icons {
  if (widget.type === "kpi") return widget.params?.metric ?? "case_count"
  if (widget.type !== "explore") return widget.type
  const { operation = "count", source = "cases", group, field } = widget.params
  if (widget.display === "number") {
    if (operation === "distinct_routes") return "variant_count"
    if (operation === "median" && field === "case.duration")
      return "median_duration"
    if (operation === "count" && source === "events") return "event_count"
    if (operation === "count" && source === "cases") return "case_count"
  }
  if (widget.display === "horizontal_bar") {
    if (group?.field === "event.activity") return "activity_frequency"
    if (group?.field === "case.route") return "top_variants"
  }
  return widget.display
}

export function WidgetIcon({ kind }: { kind: keyof typeof icons }) {
  const Icon = icons[kind]
  return (
    <span className="pm-stat-icon" data-kind={kind} aria-hidden="true">
      <Icon />
    </span>
  )
}
