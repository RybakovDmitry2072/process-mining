import { useId, useState } from "react"
import { FiChevronRight } from "react-icons/fi"
import type {
  VariantFilters,
  VariantItem,
  VariantSearchResponse,
} from "@/client"
import { duration, number, percent } from "./model"
import { Pager, Problem } from "./Shared"

const ranges = {
  case_count: {
    title: "Число экземпляров",
    unit: "",
    scale: 1,
    step: 1,
    max: undefined,
  },
  case_share: {
    title: "Доля в текущем срезе",
    unit: "%",
    scale: 100,
    step: "any",
    max: 100,
  },
  median_duration_seconds: {
    title: "Медианная длительность",
    unit: "мин",
    scale: 1 / 60,
    step: "any",
    max: undefined,
  },
} as const

type Range = keyof typeof ranges
type Mode = "most_frequent" | Range

interface Props {
  data: VariantSearchResponse | undefined
  error: unknown
  pending: boolean
  retry: () => void
  page: number
  setPage: (page: number) => void
  onFilter: (filters: VariantFilters) => void
  selected: string[]
  applied: string[] | undefined
  selectAll: () => void
  clearSelection: () => void
  selectingAll: boolean
  selectionError: unknown
  toggle: (id: string) => void
  apply: () => void
  compare: () => void
  open: (item: VariantItem) => void
  numbering: Record<string, number>
}

export function VariantPanel({
  data,
  error,
  pending,
  retry,
  page,
  setPage,
  onFilter,
  selected,
  applied,
  selectAll,
  clearSelection,
  selectingAll,
  selectionError,
  toggle,
  apply,
  compare,
  open,
  numbering,
}: Props) {
  const labelId = useId()
  const [mode, setMode] = useState<Mode>("most_frequent")
  const [minimum, setMinimum] = useState("")
  const [maximum, setMaximum] = useState("")
  const range = mode === "most_frequent" ? undefined : ranges[mode]
  const reversed =
    minimum !== "" && maximum !== "" && Number(minimum) > Number(maximum)
  const selectedIds = new Set(selected)
  const hasScenarios = !!data?.total
  const allSelected =
    hasScenarios &&
    selectedIds.size === data.total &&
    data.items.every(({ variant_id }) => selectedIds.has(variant_id))
  const partiallySelected = selectedIds.size > 0 && !allSelected
  const changed =
    applied === undefined ||
    selected.length !== applied.length ||
    selected.some((id) => !applied.includes(id))

  function changeMode(value: Mode) {
    setMode(value)
    setMinimum("")
    setMaximum("")
    if (value === "most_frequent") onFilter({})
  }

  return (
    <section className="pm-side-content" aria-labelledby={labelId}>
      <div className="pm-section-heading">
        <h2 id={labelId}>Сценарии</h2>
        {data && <span className="pm-hint">{number(data.total)} в списке</span>}
      </div>
      <label className="pm-field">
        Показать сценарии
        <select
          value={mode}
          onChange={(event) => changeMode(event.target.value as Mode)}
        >
          <option value="most_frequent">Наиболее частые</option>
          {Object.entries(ranges).map(([key, { title }]) => (
            <option value={key} key={key}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {range && (
        <form
          className="pm-range"
          onSubmit={(event) => {
            event.preventDefault()
            if (reversed) return
            onFilter({
              ...(minimum !== "" && {
                [`min_${mode}`]: Number(minimum) / range.scale,
              }),
              ...(maximum !== "" && {
                [`max_${mode}`]: Number(maximum) / range.scale,
              }),
            })
          }}
        >
          <div className="pm-field-pair">
            <label>
              От{range.unit && `, ${range.unit}`}
              <input
                type="number"
                min={0}
                max={range.max}
                step={range.step}
                value={minimum}
                onChange={(event) => setMinimum(event.target.value)}
              />
            </label>
            <label>
              До{range.unit && `, ${range.unit}`}
              <input
                type="number"
                min={0}
                max={range.max}
                step={range.step}
                value={maximum}
                onChange={(event) => setMaximum(event.target.value)}
              />
            </label>
          </div>
          {reversed && (
            <p className="pm-inline-error" role="alert">
              Нижняя граница выше верхней.
            </p>
          )}
          <div className="pm-inline">
            <button
              type="submit"
              className="pm-btn pm-soft"
              disabled={reversed}
            >
              Применить к списку
            </button>
            <button
              type="button"
              className="pm-btn pm-ghost"
              onClick={() => {
                setMinimum("")
                setMaximum("")
                onFilter({})
              }}
            >
              Сбросить
            </button>
          </div>
        </form>
      )}
      <label className="pm-variant-select-all">
        <input
          type="checkbox"
          checked={allSelected}
          ref={(input) => {
            if (input) input.indeterminate = partiallySelected
          }}
          disabled={selectingAll || (!hasScenarios && !selectedIds.size)}
          onChange={() => {
            if (allSelected || !hasScenarios) clearSelection()
            else selectAll()
          }}
        />
        <span>{selectingAll ? "Выбираем сценарии…" : "Выбрать все"}</span>
      </label>
      {selectionError != null && (
        <Problem
          error={selectionError}
          fallback="Не удалось выбрать все сценарии."
        />
      )}
      <div className="pm-variant-scroll">
        {error != null && (
          <Problem
            error={error}
            fallback="Не удалось загрузить сценарии."
            retry={retry}
          />
        )}
        {pending && <output>Загружаем сценарии…</output>}
        {data?.total === 0 && <p>В этом срезе нет сценариев.</p>}
        {!!data?.items.length && (
          <>
            <div className="pm-variant-columns">
              <span>Сценарий</span>
              <span>Экз. / доля</span>
              <span>Медиана</span>
            </div>
            {data.items.map((item) => {
              const title = `Сценарий №${numbering[item.variant_id] ?? "…"}`
              return (
                <div
                  className="pm-variant-row"
                  data-checked={selectedIds.has(item.variant_id)}
                  key={item.variant_id}
                >
                  <input
                    type="checkbox"
                    aria-label={`Выбрать ${title}`}
                    checked={selectedIds.has(item.variant_id)}
                    disabled={selectingAll}
                    onChange={() => toggle(item.variant_id)}
                  />
                  <button
                    type="button"
                    className="pm-variant-open"
                    onClick={() => open(item)}
                  >
                    <span>
                      <strong>{title}</strong>
                      <small>Шагов {number(item.activities.length)}</small>
                    </span>
                    <span className="pm-accent">
                      {number(item.case_count)} / {percent(item.case_share)}
                    </span>
                    <span>
                      {duration(item.median_observed_duration_seconds)}
                    </span>
                    <FiChevronRight />
                  </button>
                </div>
              )
            })}
          </>
        )}
        {data && data.total > 0 && (
          <Pager
            page={page}
            size={data.page_size}
            total={data.total}
            onPage={setPage}
          />
        )}
      </div>
      <footer className="pm-variant-footer">
        <p>Выбрано сценариев {number(selected.length)}</p>
        <button
          type="button"
          className="pm-btn"
          disabled={selectingAll || selected.length !== 2}
          onClick={compare}
        >
          Сравнить два маршрута
        </button>
        <button
          type="button"
          className="pm-btn pm-primary"
          disabled={selectingAll || !changed}
          onClick={apply}
        >
          {selected.length ? "Показать выбранные сценарии" : "Очистить карту"}
        </button>
      </footer>
    </section>
  )
}
