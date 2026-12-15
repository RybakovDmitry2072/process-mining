import { useInfiniteQuery } from "@tanstack/react-query"
import { FiX } from "react-icons/fi"
import { type ExploreFilter, LogsService } from "@/client"
import { OperationPicker } from "../OperationPicker"
import { SearchPicker } from "../SearchPicker"
import { statisticsRequest } from "./state"

type ValueList = "operation" | "route" | "transition"

const operationFields = new Set([
  "event.activity",
  "transition.from",
  "transition.to",
  "case.activity",
])

export function conditionValueList(
  field: string,
  operator: ExploreFilter["operator"],
): ValueList | undefined {
  if (
    operationFields.has(field) &&
    (operator !== "contains" || field === "case.activity")
  ) {
    return "operation"
  }
  if (operator === "contains") return
  if (field === "case.route") return "route"
  if (field === "transition.name") return "transition"
}

function variantValues(routes: string[][], kind: "route" | "transition") {
  return Array.from(
    new Set(
      kind === "route"
        ? routes.map((route) => route.join(" → "))
        : routes.flatMap((route) =>
            route
              .slice(1)
              .map((activity, index) => `${route[index]} → ${activity}`),
          ),
    ),
  )
}

export function ConditionValuePicker({
  logId,
  kind,
  operations,
  condition,
  update,
}: {
  logId: string
  kind: ValueList
  operations: { route: string[]; other: string[] }
  condition: ExploreFilter
  update: (value: string | string[]) => void
}) {
  const variants = useInfiniteQuery({
    queryKey: ["statistics-filter-variants", logId],
    enabled: kind !== "operation",
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      statisticsRequest(
        LogsService.searchVariants({
          logId,
          requestBody: { page: pageParam, page_size: 100 },
        }),
        signal,
      ),
    getNextPageParam: ({ page, page_size, total }) =>
      page * page_size < total ? page + 1 : undefined,
    staleTime: Infinity,
    retry: false,
  })
  const multiple = condition.operator === "in"
  const selected = Array.isArray(condition.value)
    ? Array.from(new Set(condition.value.filter(Boolean)))
    : []
  const label = multiple ? "Добавить значение" : "Значение"
  const value = typeof condition.value === "string" ? condition.value : ""
  const available = (items: string[]) =>
    multiple ? items.filter((item) => !selected.includes(item)) : items
  const onChange = (next: string) =>
    update(multiple ? [...selected, next] : next)
  const routes = variants.data?.pages.flatMap((page) =>
    page.items.map(({ activities }) => activities),
  )

  return (
    <div className="pm-explore-condition-values">
      {multiple && selected.length > 0 && (
        <div className="pm-inline">
          {selected.map((item) => (
            <button
              className="pm-btn pm-ghost"
              type="button"
              key={item}
              aria-label={`Убрать «${item}»`}
              onClick={() => update(selected.filter((value) => value !== item))}
            >
              {item} <FiX />
            </button>
          ))}
        </div>
      )}
      {(!multiple || selected.length < 50) &&
        (kind === "operation" ? (
          <OperationPicker
            label={label}
            value={value}
            options={{
              route: available(operations.route),
              other: available(operations.other),
            }}
            allowCustomValue={!multiple}
            required={!multiple}
            onChange={onChange}
          />
        ) : (
          <SearchPicker
            label={label}
            value={value}
            placeholder={kind === "route" ? "Найти маршрут" : "Найти переход"}
            groups={[
              {
                label: kind === "route" ? "Маршруты" : "Переходы",
                items: available(variantValues(routes ?? [], kind)),
              },
            ]}
            allowCustomValue={!multiple}
            required={!multiple}
            onChange={onChange}
          />
        ))}
      {kind !== "operation" && (
        <>
          {variants.isFetching && <output>Загружаем варианты…</output>}
          {variants.isError && <output>Не удалось загрузить варианты.</output>}
          {(variants.hasNextPage || variants.isError) && (
            <button
              className="pm-btn pm-ghost"
              type="button"
              disabled={variants.isFetching}
              onClick={() => {
                if (variants.hasNextPage) void variants.fetchNextPage()
                else void variants.refetch()
              }}
            >
              {variants.isError ? "Повторить загрузку" : "Загрузить ещё"}
            </button>
          )}
        </>
      )}
    </div>
  )
}
