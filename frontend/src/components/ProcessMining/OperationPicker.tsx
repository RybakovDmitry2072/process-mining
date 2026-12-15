import { useQuery } from "@tanstack/react-query"
import { type ComponentProps, useMemo } from "react"
import { LogsService } from "@/client"
import { SearchPicker } from "./SearchPicker"

const operationOrder = new Intl.Collator("ru", {
  numeric: true,
  sensitivity: "base",
})

export function OperationPicker({
  options: { route, other },
  placeholder = "Найти операцию",
  ...props
}: Omit<ComponentProps<typeof SearchPicker>, "groups" | "placeholder"> & {
  options: { route: string[]; other: string[] }
  placeholder?: string
}) {
  return (
    <SearchPicker
      {...props}
      groups={[
        { label: "Самый частый маршрут", items: route },
        { label: route.length ? "Другие операции" : "Операции", items: other },
      ]}
      placeholder={placeholder}
      emptyLabel="Нет операций"
    />
  )
}

export function useOperationOptions(logId: string, activities: string[]) {
  const mainRoute = useQuery({
    queryKey: ["log-main-route", logId],
    enabled: activities.length > 0,
    queryFn: async ({ signal }) => {
      const request = LogsService.searchVariants({
        logId,
        requestBody: {
          sort_by: "case_count",
          sort_order: "desc",
          page_size: 1,
        },
      })
      const cancel = () => request.cancel()
      signal.addEventListener("abort", cancel, { once: true })
      try {
        const result = await request
        signal.throwIfAborted()
        return result.items[0]?.activities ?? []
      } finally {
        signal.removeEventListener("abort", cancel)
      }
    },
    staleTime: Infinity,
    retry: false,
  })
  return useMemo(() => {
    const route = Array.from(new Set(mainRoute.data))
    const routeSet = new Set(route)
    const other = Array.from(new Set(activities))
      .filter((name) => name && !routeSet.has(name))
      .sort(
        (a, b) => operationOrder.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0),
      )
    return { route, other }
  }, [activities, mainRoute.data])
}
