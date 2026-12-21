import { useEffect, useRef, useState } from "react"
import { FiEye, FiX } from "react-icons/fi"
import type {
  AnalysisFilters,
  BoardExploreWidget,
  ExploreCatalog,
  ExploreParams,
} from "@/client"
import { ChoiceField } from "../ChoiceField"
import { useOperationOptions } from "../OperationPicker"
import { Problem } from "../Shared"
import { ExploreAppearance } from "./ExploreAppearance"
import { ExploreDataSettings } from "./ExploreDataSettings"
import { Conditions } from "./ExploreFilters"
import { ExploreGroupingSettings } from "./ExploreGroupingSettings"
import { ExplorePeriodFields } from "./ExplorePeriodFields"
import {
  changeDisplay,
  changeGrouping,
  displayLabels,
  selectedPeriodField,
} from "./exploreCard"
import { editableCard, prepareExploreCard } from "./exploreForm"
import { dateInputFormatter, localDateInput } from "./format"
import { StatisticsChart } from "./StatisticsChart"
import { useStatisticsResults } from "./state"
import { WidgetIcon, widgetKind } from "./WidgetIcon"

function Preview({
  logId,
  filters,
  widget,
  catalog,
}: {
  logId: string
  filters: AnalysisFilters
  widget: BoardExploreWidget
  catalog: ExploreCatalog
}) {
  const panel = useRef<HTMLDivElement>(null)
  const results = useStatisticsResults(logId, {
    revision: 0,
    filters,
    widgets: [widget],
  })
  const result = results.visible[widget.id]
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest" })
  }, [])
  return (
    <div
      ref={panel}
      className="pm-stat-preview pm-stat-card"
      data-kind={widgetKind(widget)}
    >
      {result ? (
        <StatisticsChart
          widget={widget}
          result={result}
          fields={catalog.fields}
        />
      ) : results.isError ? (
        <Problem
          error={results.error}
          fallback="Не удалось рассчитать данные."
          retry={() => results.refetch()}
        />
      ) : (
        <output className="pm-stat-no-data">Считаем данные…</output>
      )}
    </div>
  )
}

export function ExploreSettings({
  logId,
  widget,
  catalog,
  timezone,
  activities,
  filters,
  onSave,
  onRemove,
  duplicate,
}: {
  logId: string
  widget: BoardExploreWidget
  catalog: ExploreCatalog
  timezone: string
  activities: string[]
  filters: AnalysisFilters
  onSave: (widget: BoardExploreWidget) => void
  onRemove?: () => void
  duplicate?: (widget: BoardExploreWidget) => void
}) {
  const operations = useOperationOptions(logId, activities)
  const [draft, updateDraft] = useState(() => editableCard(widget))
  const [error, setError] = useState("")
  const formatter = dateInputFormatter(timezone)
  const [period, setPeriod] = useState(() => ({
    from: localDateInput(formatter, widget.params.from_at),
    to: localDateInput(formatter, widget.params.to_at),
  }))
  const [preview, setPreview] = useState<BoardExploreWidget>()
  function setDraft(next: Parameters<typeof updateDraft>[0]) {
    setPreview(undefined)
    setError("")
    updateDraft(next)
  }
  const params = draft.params
  const fields = catalog.fields.filter(({ sources }) =>
    sources.includes(params.source ?? "cases"),
  )
  const patch = (change: Partial<ExploreParams>) =>
    setDraft((current) => ({
      ...current,
      params: { ...current.params, ...change },
    }))

  function submit(action: (widget: BoardExploreWidget) => void) {
    const prepared = prepareExploreCard(draft, period, formatter)
    if (typeof prepared === "string") setError(prepared)
    else action(prepared)
  }

  return (
    <form
      className="pm-stat-settings pm-explore-settings"
      onSubmit={(event) => {
        event.preventDefault()
        submit(onSave)
      }}
    >
      <div className="pm-stat-definition">
        <label className="pm-field">
          Название карточки
          <input
            required
            maxLength={120}
            value={draft.title ?? ""}
            onChange={(event) =>
              setDraft({ ...draft, title: event.currentTarget.value })
            }
          />
        </label>
        <div className="pm-stat-display-choice">
          <WidgetIcon kind={draft.display} />
          <ChoiceField
            title="Вид графика"
            value={draft.display}
            options={catalog.displays.map((display) => [
              display,
              displayLabels[display],
            ])}
            onChange={(display) =>
              setDraft({
                ...draft,
                display,
                params: {
                  ...params,
                  ...changeDisplay(params, display, fields),
                },
              })
            }
          />
        </div>
      </div>
      <ExploreDataSettings
        logId={logId}
        params={params}
        catalog={catalog}
        fields={fields}
        activities={activities}
        patch={patch}
      />
      <ExploreGroupingSettings
        display={draft.display}
        params={params}
        fields={fields}
        onGroupChange={(group) => patch(changeGrouping(group))}
        patch={patch}
      />
      <Conditions
        title="Фильтры карточки"
        fields={fields}
        logId={logId}
        operations={operations}
        conditions={params.filters ?? []}
        update={(filters) => patch({ filters })}
      >
        <ExplorePeriodFields
          timezone={timezone}
          period={period}
          fields={fields}
          periodField={selectedPeriodField(params)}
          onFieldChange={(period_field) => patch({ period_field })}
          onPeriodChange={(next) => {
            setPreview(undefined)
            setError("")
            setPeriod(next)
          }}
        />
      </Conditions>
      {params.operation === "case_rate" && (
        <Conditions
          title="Условия числителя"
          fields={fields}
          logId={logId}
          operations={operations}
          conditions={params.numerator ?? []}
          update={(numerator) => patch({ numerator })}
        />
      )}
      <ExploreAppearance
        widget={draft}
        fields={fields}
        onChange={(change) =>
          setDraft((current) => ({ ...current, ...change }))
        }
      />
      <div className="pm-stat-preview-section">
        <button
          type="button"
          className="pm-btn"
          aria-expanded={!!preview}
          onClick={(event) => {
            if (preview) setPreview(undefined)
            else if (event.currentTarget.form?.reportValidity())
              submit(setPreview)
          }}
        >
          {preview ? (
            <>
              <FiX /> Скрыть предпросмотр
            </>
          ) : (
            <>
              <FiEye /> Предпросмотр
            </>
          )}
        </button>
        {preview && (
          <Preview
            logId={logId}
            filters={filters}
            widget={preview}
            catalog={catalog}
          />
        )}
      </div>
      <div className="pm-stat-settings-actions">
        {error && <p role="alert">{error}</p>}
        {onRemove && (
          <button type="button" className="pm-btn pm-danger" onClick={onRemove}>
            Удалить карточку
          </button>
        )}
        {duplicate && (
          <button
            type="button"
            className="pm-btn"
            onClick={(event) => {
              if (event.currentTarget.form?.reportValidity()) submit(duplicate)
            }}
          >
            Дублировать
          </button>
        )}
        <button type="submit" className="pm-btn pm-primary">
          {onRemove ? "Применить" : "Построить"}
        </button>
      </div>
    </form>
  )
}
