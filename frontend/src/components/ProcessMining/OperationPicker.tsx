import { Combobox, createListCollection } from "@chakra-ui/react"
import { useQuery } from "@tanstack/react-query"
import { type Ref, useMemo, useState } from "react"
import { FiCheck, FiChevronDown, FiX } from "react-icons/fi"
import { LogsService } from "@/client"

const operationOrder = new Intl.Collator("ru", {
  numeric: true,
  sensitivity: "base",
})

function searchText(value: string) {
  return value.trim().toLocaleLowerCase("ru").replace(/ё/g, "е")
}

export function OperationPicker({
  label,
  value,
  options: { route, other },
  allowCustomValue = false,
  placeholder = "Найти операцию",
  inputRef,
  onEscape,
  onChange,
}: {
  label: string
  value: string
  options: { route: string[]; other: string[] }
  allowCustomValue?: boolean
  placeholder?: string
  inputRef?: Ref<HTMLInputElement>
  onEscape?: () => void
  onChange: (value: string) => void
}) {
  const [query, setQuery] = useState<string | null>(null)
  const term = searchText(query ?? "")
  const groups = [
    { label: "Самый частый маршрут", items: route },
    { label: route.length ? "Другие операции" : "Операции", items: other },
  ].map((group) => ({
    ...group,
    items: term
      ? group.items.filter((item) => searchText(item).includes(term))
      : group.items,
  }))
  const collection = createListCollection({
    items: groups.flatMap(({ items }) => items),
  })

  return (
    <Combobox.Root
      className="pm-operation-picker"
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape" || !onEscape) return
        const input = event.currentTarget.querySelector('[role="combobox"]')
        if (input?.getAttribute("aria-expanded") !== "true") {
          event.stopPropagation()
          onEscape()
        }
      }}
      collection={collection}
      value={value ? [value] : []}
      inputValue={query ?? value}
      onInputValueChange={({ inputValue, reason }) => {
        if (reason !== "input-change") return
        setQuery(inputValue)
        if (allowCustomValue) onChange(inputValue)
      }}
      onValueChange={({ value: [selected] }) => {
        if (selected !== undefined) onChange(selected)
        setQuery(null)
      }}
      onOpenChange={({ open }) => {
        if (!open) setQuery(null)
      }}
      openOnClick
      inputBehavior="autohighlight"
      allowCustomValue={allowCustomValue}
      required={!allowCustomValue}
      positioning={{ strategy: "fixed", sameWidth: true }}
      translations={{ triggerLabel: `Показать варианты для поля «${label}»` }}
    >
      <Combobox.Label>{label}</Combobox.Label>
      <Combobox.Control>
        <Combobox.Input
          ref={inputRef}
          placeholder={placeholder}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Combobox.IndicatorGroup>
          {allowCustomValue && value && (
            <button
              type="button"
              className="pm-operation-clear"
              aria-label={`Очистить поле «${label}»`}
              onClick={() => {
                setQuery(null)
                onChange("")
              }}
            >
              <FiX />
            </button>
          )}
          <Combobox.Trigger>
            <FiChevronDown />
          </Combobox.Trigger>
        </Combobox.IndicatorGroup>
      </Combobox.Control>
      <Combobox.Positioner>
        <Combobox.Content className="pm-operation-options">
          <Combobox.Empty>
            {term ? "Ничего не найдено" : "Нет операций"}
          </Combobox.Empty>
          {groups.map(({ label: groupLabel, items }) =>
            items.length ? (
              <Combobox.ItemGroup key={groupLabel}>
                <Combobox.ItemGroupLabel>{groupLabel}</Combobox.ItemGroupLabel>
                {items.map((item) => (
                  <Combobox.Item key={item} item={item}>
                    <Combobox.ItemText>{item}</Combobox.ItemText>
                    <Combobox.ItemIndicator>
                      <FiCheck />
                    </Combobox.ItemIndicator>
                  </Combobox.Item>
                ))}
              </Combobox.ItemGroup>
            ) : null,
          )}
        </Combobox.Content>
      </Combobox.Positioner>
    </Combobox.Root>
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
