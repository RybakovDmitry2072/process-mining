import { useState } from "react"
import type {
  BoardExploreWidget,
  ExploreCatalog,
  ExploreParams,
} from "@/client"
import { ChoiceField } from "../ChoiceField"
import { useOperationOptions } from "../OperationPicker"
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

export function ExploreSettings({
  logId,
  widget,
  catalog,
  timezone,
  activities,
  onSave,
  onRemove,
  duplicate,
}: {
  logId: string
  widget: BoardExploreWidget
  catalog: ExploreCatalog
  timezone: string
  activities: string[]
  onSave: (widget: BoardExploreWidget) => void
  onRemove?: () => void
  duplicate?: (widget: BoardExploreWidget) => void
}) {
  const operations = useOperationOptions(logId, activities)
  const [draft, setDraft] = useState(() => editableCard(widget))
  const [error, setError] = useState("")
  const formatter = dateInputFormatter(timezone)
  const [period, setPeriod] = useState(() => ({
    from: localDateInput(formatter, widget.params.from_at),
    to: localDateInput(formatter, widget.params.to_at),
  }))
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
      <fieldset className="pm-explore-conditions">
        <legend>Карточка</legend>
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
              params: { ...params, ...changeDisplay(params, display, fields) },
            })
          }
        />
      </fieldset>
      <ExploreDataSettings
        logId={logId}
        params={params}
        catalog={catalog}
        fields={fields}
        activities={activities}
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
          onPeriodChange={setPeriod}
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
      <ExploreGroupingSettings
        display={draft.display}
        params={params}
        fields={fields}
        onGroupChange={(group) => patch(changeGrouping(group))}
        patch={patch}
      />
      <ExploreAppearance
        widget={draft}
        fields={fields}
        onChange={(change) =>
          setDraft((current) => ({ ...current, ...change }))
        }
      />
      {error && <p role="alert">{error}</p>}
      <div className="pm-stat-settings-actions">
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
