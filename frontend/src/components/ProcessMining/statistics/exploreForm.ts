import type { BoardExploreWidget, ExploreFilter } from "@/client"
import type { PeriodInput } from "./ExplorePeriodFields"
import { selectedPeriodField } from "./exploreCard"
import { dateInputToInstant } from "./format"
import { groupInterval, intervalError, withGroupInterval } from "./interval"

export function editableCard(widget: BoardExploreWidget): BoardExploreWidget {
  const group = widget.params.group
  const interval = group && groupInterval(group)
  return {
    ...widget,
    params: {
      ...widget.params,
      period_field: selectedPeriodField(widget.params),
      group: group && interval ? withGroupInterval(group, interval) : group,
    },
  }
}

function cleanConditions(conditions: ExploreFilter[] = []) {
  return conditions.map((condition) =>
    Array.isArray(condition.value)
      ? {
          ...condition,
          value: condition.value.map((value) => value.trim()).filter(Boolean),
        }
      : condition,
  )
}

export function prepareExploreCard(
  draft: BoardExploreWidget,
  period: PeriodInput,
  formatter: Intl.DateTimeFormat,
): BoardExploreWidget | string {
  const params = draft.params
  if (
    params.source === "segments" &&
    (!params.route_segment?.from_activity || !params.route_segment.to_activity)
  ) {
    return "Выбери начальную и конечную операции участка."
  }

  const from = dateInputToInstant(formatter, period.from, params.from_at)
  const to = dateInputToInstant(formatter, period.to, params.to_at)
  if (from === undefined || to === undefined) {
    return "Это местное время отсутствует из-за перевода часов. Выбери другое время."
  }
  if (from && to && Date.parse(from) >= Date.parse(to)) {
    return "Конец периода должен быть позже начала."
  }
  if (params.operation === "case_rate" && !params.numerator?.length) {
    return "Добавь условие числителя для доли экземпляров."
  }

  const title = draft.title?.trim()
  if (!title) return "Введите название карточки."
  const invalidInterval = intervalError(params.group)
  if (invalidInterval) return invalidInterval

  const filters = cleanConditions(params.filters)
  const numerator = cleanConditions(params.numerator)
  if (
    [...filters, ...numerator].some(
      ({ value }) =>
        Array.isArray(value) && (value.length < 1 || value.length > 50),
    )
  ) {
    return "Для условия «Одно из» укажи от 1 до 50 значений."
  }
  return {
    ...draft,
    title,
    params: { ...params, from_at: from, to_at: to, filters, numerator },
  }
}
