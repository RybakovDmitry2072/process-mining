import type {
  BoardExploreWidget,
  CatalogWidget,
  ExploreCatalog,
  ExploreField,
  ExploreGroup,
  ExploreParams,
} from "@/client"
import { widgetTitle } from "./catalog"
import type { Widget } from "./state"

export const displayLabels = {
  number: "Показатель",
  line: "Линейная диаграмма",
  bar: "Вертикальные столбцы",
  horizontal_bar: "Горизонтальные столбцы",
  histogram: "Гистограмма",
  table: "Таблица",
}

export const sources = {
  cases: "Экземпляры",
  events: "События",
  transitions: "Переходы",
  segments: "Участок маршрута",
}
export const groups = {
  none: "Без группировки",
  category: "По значениям поля",
  time: "По времени",
  bins: "По числовым интервалам",
}
export const timeFields = {
  cases: "case.start",
  events: "event.time",
  transitions: "transition.time",
  segments: "segment.start",
}
export type Display = BoardExploreWidget["display"]
export type GroupKind = keyof typeof groups

export function groupModes(display: Display): GroupKind[] {
  switch (display) {
    case "number":
      return ["none"]
    case "line":
      return ["time"]
    case "histogram":
      return ["bins"]
    case "table":
      return ["none", "category", "time", "bins"]
    default:
      return ["category", "time"]
  }
}

export function groupFields(fields: ExploreField[], kind: GroupKind) {
  return fields.filter((field) => {
    if (kind === "time") return field.kind === "datetime"
    if (kind === "bins") return field.kind === "number"
    return field.kind !== "datetime" && field.kind !== "activity_list"
  })
}

export function grouping(
  fields: ExploreField[],
  kind: GroupKind,
  source: NonNullable<ExploreParams["source"]>,
): ExploreGroup | null {
  if (kind === "none") return null
  const allowed = groupFields(fields, kind)
  const preferred =
    kind === "time"
      ? timeFields[source]
      : kind === "bins"
        ? source === "segments"
          ? "segment.duration"
          : "case.duration"
        : {
            cases: "case.route",
            events: "event.activity",
            transitions: "transition.name",
            segments: "case.route",
          }[source]
  const field = allowed.find((field) => field.id === preferred) ?? allowed[0]
  if (!field) return null
  return {
    kind,
    field: field.id,
    ...(kind === "time" ? { interval: { amount: 1, unit: "day" } } : {}),
  }
}

export function exploreDraft(
  display: Display,
  catalog: ExploreCatalog,
): BoardExploreWidget {
  return {
    id: crypto.randomUUID(),
    type: "explore",
    title: displayLabels[display],
    display,
    layout: { x: 0, y: 0, width: 448, height: 306 },
    params: {
      source: "cases",
      operation: "count",
      group: grouping(
        catalog.fields.filter((field) => field.sources.includes("cases")),
        groupModes(display)[0],
        "cases",
      ),
    },
  }
}

export function numeric(operation?: ExploreParams["operation"]) {
  return (
    operation === "sum" ||
    operation === "mean" ||
    operation === "median" ||
    operation === "p90"
  )
}

export function exploreTemplate(
  type: CatalogWidget["type"],
  catalog: ExploreCatalog,
) {
  switch (type) {
    case "kpi":
      return exploreDraft("number", catalog)
    case "case_starts": {
      const chart = exploreDraft("line", catalog)
      return {
        ...chart,
        title: "Динамика запусков",
        params: {
          ...chart.params,
          group: {
            kind: "time",
            field: "case.start",
            interval: { amount: 1, unit: "week" },
          },
        },
      } satisfies BoardExploreWidget
    }
    case "case_duration_histogram":
      return {
        ...exploreDraft("histogram", catalog),
        title: "Распределение длительности",
      } satisfies BoardExploreWidget
    case "activity_frequency": {
      const chart = exploreDraft("horizontal_bar", catalog)
      return {
        ...chart,
        title: "Частота операций",
        params: {
          source: "events",
          operation: "count",
          group: { kind: "category", field: "event.activity" },
        },
      } satisfies BoardExploreWidget
    }
    case "top_variants":
      return {
        ...exploreDraft("horizontal_bar", catalog),
        title: "Топ маршрутов",
      }
    case "case_attribute": {
      const field = catalog.fields.find(
        (item) => item.id.startsWith("case.attr.") && item.kind !== "datetime",
      )
      if (!field) return
      return {
        ...exploreDraft("horizontal_bar", catalog),
        title: "Разрез по атрибуту",
        params: {
          source: "cases",
          operation: "count",
          group: { kind: "category", field: field.id },
        },
      } satisfies BoardExploreWidget
    }
  }
}

export function eventDynamicsTemplate(
  catalog: ExploreCatalog,
): BoardExploreWidget {
  return {
    ...exploreDraft("line", catalog),
    title: "Динамика событий",
    params: {
      source: "events",
      operation: "count",
      group: {
        kind: "time",
        field: "event.time",
        interval: { amount: 1, unit: "hour" },
      },
    },
  }
}

export function routeSegmentTemplate(
  catalog: ExploreCatalog,
): BoardExploreWidget {
  return {
    ...exploreDraft("histogram", catalog),
    title: "Участок маршрута",
    params: {
      source: "segments",
      operation: "count",
      group: { kind: "bins", field: "segment.duration" },
    },
  }
}

export function asExploreWidget(
  widget: Widget,
  catalog: ExploreCatalog,
): BoardExploreWidget | undefined {
  if (widget.type === "explore") return widget
  const template = exploreTemplate(widget.type, catalog)
  if (!template) return undefined

  const card = {
    ...template,
    id: widget.id,
    title: widgetTitle(widget),
    layout: widget.layout,
  }
  switch (widget.type) {
    case "kpi":
      switch (widget.params?.metric) {
        case "event_count":
          return { ...card, params: { source: "events", operation: "count" } }
        case "variant_count":
          return {
            ...card,
            params: { source: "cases", operation: "distinct_routes" },
          }
        case "median_duration":
          return {
            ...card,
            params: {
              source: "cases",
              operation: "median",
              field: "case.duration",
            },
          }
        default:
          return card
      }
    case "case_starts":
      return {
        ...card,
        display: widget.display ?? "line",
        params: {
          ...card.params,
          group: {
            kind: "time",
            field: "case.start",
            step: widget.params?.interval ?? "week",
          },
        },
      }
    case "case_duration_histogram":
      return {
        ...card,
        params: {
          ...card.params,
          group: {
            kind: "bins",
            field: "case.duration",
            bins: widget.params?.bins ?? 10,
          },
        },
      }
    case "activity_frequency":
      return {
        ...card,
        params: {
          ...card.params,
          operation:
            widget.params?.measure === "case_count"
              ? "distinct_cases"
              : "count",
          limit: widget.params?.limit ?? 10,
        },
      }
    case "top_variants":
      return {
        ...card,
        params: { ...card.params, limit: widget.params?.limit ?? 10 },
      }
    case "case_attribute": {
      const field = `case.attr.${widget.params.attribute}`
      if (
        !catalog.fields.some(
          (item) => item.id === field && item.kind !== "datetime",
        )
      )
        return undefined
      return {
        ...card,
        params: {
          ...card.params,
          limit: 100,
          group: { kind: "category", field },
        },
      }
    }
  }
}

export function selectedPeriodField(params: ExploreParams) {
  return (
    params.period_field ??
    (params.group?.kind === "time"
      ? params.group.field
      : timeFields[params.source ?? "cases"])
  )
}

export function changeGrouping(
  group: ExploreGroup | null,
): Partial<ExploreParams> {
  return {
    group,
    ...(group?.kind === "bins" && {
      operation: "count",
      field: null,
      numerator: [],
    }),
  }
}

export function changeDisplay(
  params: ExploreParams,
  display: Display,
  fields: ExploreField[],
): Partial<ExploreParams> {
  const modes = groupModes(display)
  const kind = params.group?.kind ?? "none"
  return modes.includes(kind)
    ? {}
    : changeGrouping(grouping(fields, modes[0], params.source ?? "cases"))
}

export function changeSource(
  params: ExploreParams,
  source: NonNullable<ExploreParams["source"]>,
  fields: ExploreField[],
): Partial<ExploreParams> {
  const available = fields.filter((field) => field.sources.includes(source))
  const ids = new Set(available.map(({ id }) => id))
  const next = grouping(available, params.group?.kind ?? "none", source)
  const { interval, step } = params.group ?? {}
  return {
    source,
    route_segment: source === "segments" ? params.route_segment : null,
    field: numeric(params.operation)
      ? source === "segments"
        ? "segment.duration"
        : (available.find(
            ({ id, kind }) => kind === "number" && id === params.field,
          )?.id ?? available.find(({ kind }) => kind === "number")?.id)
      : null,
    group:
      next?.kind === "time" && (interval || step)
        ? { ...next, interval, step }
        : next,
    period_field: ids.has(selectedPeriodField(params))
      ? selectedPeriodField(params)
      : timeFields[source],
    filters: params.filters?.filter(({ field }) => ids.has(field)),
    numerator: params.numerator?.filter(({ field }) => ids.has(field)),
  }
}
