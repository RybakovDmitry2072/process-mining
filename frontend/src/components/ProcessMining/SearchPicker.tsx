import { Combobox, createListCollection } from "@chakra-ui/react"
import { type Ref, useState } from "react"
import { FiCheck, FiChevronDown, FiX } from "react-icons/fi"

function searchText(value: string) {
  return value.trim().toLocaleLowerCase("ru").replace(/ё/g, "е")
}

export function SearchPicker({
  label,
  value,
  groups,
  allowCustomValue = false,
  placeholder,
  emptyLabel = "Нет вариантов",
  required = !allowCustomValue,
  clearable = allowCustomValue,
  inputRef,
  onEscape,
  onChange,
}: {
  label: string
  value: string
  groups: { label: string; items: string[] }[]
  allowCustomValue?: boolean
  placeholder: string
  emptyLabel?: string
  required?: boolean
  clearable?: boolean
  inputRef?: Ref<HTMLInputElement>
  onEscape?: () => void
  onChange: (value: string) => void
}) {
  const [query, setQuery] = useState<string | null>(null)
  const term = searchText(query ?? "")
  const matches = groups.map((group) => ({
    ...group,
    items: term
      ? group.items.filter((item) => searchText(item).includes(term))
      : group.items,
  }))
  const collection = createListCollection({
    items: matches.flatMap(({ items }) => items),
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
      required={required}
      positioning={{
        strategy: "fixed",
        sameWidth: true,
        hideWhenDetached: true,
      }}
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
          {clearable && value && (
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
            {term ? "Ничего не найдено" : emptyLabel}
          </Combobox.Empty>
          {matches.map(({ label: groupLabel, items }) =>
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
