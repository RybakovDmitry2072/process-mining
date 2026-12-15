import { createListCollection, Select } from "@chakra-ui/react"
import { FiCheck, FiChevronDown } from "react-icons/fi"

export function ChoiceField<T extends string>({
  title,
  value,
  defaultValue,
  options,
  onChange,
  name,
  required = true,
  placeholder = "Выберите значение",
}: {
  title: string
  value?: T | ""
  defaultValue?: T | ""
  options: [T, string][]
  onChange?: (value: T) => void
  name?: string
  required?: boolean
  placeholder?: string
}) {
  const collection = createListCollection({
    items: options.map(([value, label]) => ({ value, label })),
  })

  return (
    <Select.Root
      className="pm-field pm-choice-field"
      collection={collection}
      value={value === undefined ? undefined : value ? [value] : []}
      defaultValue={defaultValue ? [defaultValue] : undefined}
      name={name}
      required={required}
      onValueChange={({ items }) => {
        if (items[0]) onChange?.(items[0].value)
      }}
      positioning={{
        strategy: "fixed",
        sameWidth: true,
        hideWhenDetached: true,
      }}
    >
      <Select.HiddenSelect />
      <Select.Label>{title}</Select.Label>
      <Select.Control>
        <Select.Trigger>
          <Select.ValueText placeholder={placeholder} />
          <Select.IndicatorGroup>
            <Select.Indicator>
              <FiChevronDown />
            </Select.Indicator>
          </Select.IndicatorGroup>
        </Select.Trigger>
      </Select.Control>
      <Select.Positioner>
        <Select.Content className="pm-operation-options">
          {collection.items.map((item) => (
            <Select.Item key={item.value} item={item}>
              <Select.ItemText>{item.label}</Select.ItemText>
              <Select.ItemIndicator>
                <FiCheck />
              </Select.ItemIndicator>
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Positioner>
    </Select.Root>
  )
}
