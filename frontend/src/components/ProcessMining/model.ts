import {
  type AnalysisFilters,
  ApiError,
  LogsService,
  type VariantItem,
} from "@/client"

export interface GraphNode {
  id: string
  label: string
  event_count: number
  case_count: number
  variant_ids?: string[]
}

export interface GraphEdge {
  source: string
  target: string
  occurrence_count: number
  case_count: number
  median_interval_seconds: number
  variant_ids?: string[]
}

export interface Analysis {
  summary: { event_count: number; case_count: number; variant_count: number }
  graph: { nodes: GraphNode[]; edges: GraphEdge[] }
  variants?: VariantItem[]
}

export function edgeId({ source, target }: GraphEdge) {
  return `${source}:${target}`
}

export async function findLog(logId: string, signal: AbortSignal) {
  for (let page = 1; !signal.aborted; page++) {
    const data = await LogsService.listLogs({ page, pageSize: 100 })
    const log = data.items.find((item) => item.log_id === logId)
    if (log || page * data.page_size >= data.total) return log ?? null
  }
  signal.throwIfAborted()
  return null
}

const numberFormat = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 })
export const number = (value: number) => numberFormat.format(value)
export const percent = (value: number) => `${number(value * 100)}%`

export function duration(seconds: number) {
  if (seconds < 60) return `${number(seconds)} с`
  if (seconds < 3600) return `${number(seconds / 60)} мин`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return `${number(hours)} ч${minutes ? ` ${minutes} мин` : ""}`
}

export function formatDate(
  value: string | null | undefined,
  timeZone = "UTC",
  includeTime = false,
) {
  if (!value) return "—"
  const timestamp = /(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : `${value}Z`
  return new Intl.DateTimeFormat("ru", {
    dateStyle: "short",
    ...(includeTime && { timeStyle: "short" }),
    timeZone,
  }).format(new Date(timestamp))
}

export function errorMessage(error: unknown, fallback: string) {
  if (
    error instanceof ApiError &&
    error.body &&
    typeof error.body === "object"
  ) {
    const body = error.body as { message?: unknown; detail?: unknown }
    if (typeof body.message === "string") return body.message
    if (typeof body.detail === "string") return body.detail
  }
  return fallback
}

export function analysisFilterChips(filters: AnalysisFilters) {
  const {
    activity,
    activity_repetition,
    case_attribute,
    date_from,
    date_to,
    min_duration_seconds,
    max_duration_seconds,
  } = filters
  const chips: { key: keyof AnalysisFilters; label: string }[] = []
  if (date_from) chips.push({ key: "date_from", label: `С ${date_from}` })
  if (date_to) chips.push({ key: "date_to", label: `По ${date_to}` })
  if (activity) chips.push({ key: "activity", label: activity })
  if (activity_repetition)
    chips.push({
      key: "activity_repetition",
      label: `${activity_repetition.activity} ≥ ${activity_repetition.min_count} раз(а)`,
    })
  if (case_attribute)
    chips.push({
      key: "case_attribute",
      label: `${case_attribute.name} = ${case_attribute.value}`,
    })
  if (min_duration_seconds != null)
    chips.push({
      key: "min_duration_seconds",
      label: `Длительность от ${duration(min_duration_seconds)}`,
    })
  if (max_duration_seconds != null)
    chips.push({
      key: "max_duration_seconds",
      label: `Длительность до ${duration(max_duration_seconds)}`,
    })
  return chips
}
