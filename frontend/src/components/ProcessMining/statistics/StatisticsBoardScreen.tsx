import { useQuery } from "@tanstack/react-query"
import { useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { FiBarChart2, FiFilter, FiPlus } from "react-icons/fi"
import {
  type BoardExploreWidget,
  LogsService,
  type StatisticsBoard,
} from "@/client"
import { AnalysisMenu } from "../AnalysisMenu"
import { GeneralFilters } from "../GeneralFilters"
import { DetailDrawer, Problem } from "../Shared"
import { newWidget, overviewWidgets, widgetLabels } from "./catalog"
import { ExploreDetails } from "./ExploreDetails"
import { ExploreSettings } from "./ExploreSettings"
import {
  asExploreWidget,
  displayLabels,
  eventDynamicsTemplate,
  exploreDraft,
  exploreTemplate,
  routeSegmentTemplate,
} from "./exploreCard"
import { arrangeWidgets, placeWidget } from "./layout"
import { type LayoutChange, StatisticsCanvas } from "./StatisticsCanvas"
import {
  boardKey,
  initialViewport,
  statisticsRequest,
  useStatisticsBoard,
  useStatisticsResults,
  type Widget,
} from "./state"
import { WidgetIcon } from "./WidgetIcon"
import { WidgetSettings } from "./WidgetSettings"
import "./statistics.css"

const noWidgets: NonNullable<StatisticsBoard["widgets"]> = []

export function StatisticsBoardScreen({
  logId,
  activities,
  firstEvent,
  lastEvent,
  timezone = "UTC",
  actionsTarget,
}: {
  logId: string
  activities: string[]
  firstEvent?: string | null
  lastEvent?: string | null
  timezone?: string
  actionsTarget: HTMLDivElement | null
}) {
  const board = useQuery({
    queryKey: boardKey(logId),
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: ({ signal }) =>
      statisticsRequest(LogsService.getBoard({ logId }), signal),
  })
  if (board.data) {
    return (
      <BoardEditor
        logId={logId}
        initial={board.data}
        spanDays={
          firstEvent && lastEvent
            ? (Date.parse(lastEvent) - Date.parse(firstEvent)) / 86400000
            : undefined
        }
        activities={activities}
        timezone={timezone}
        actionsTarget={actionsTarget}
      />
    )
  }

  return (
    <main
      className="pm-stat-screen pm-stat-center"
      aria-label="Статистика журнала"
    >
      {board.isError ? (
        <Problem
          error={board.error}
          fallback="Не удалось загрузить холст."
          retry={() => board.refetch()}
        />
      ) : (
        <output>Загружаем холст…</output>
      )}
    </main>
  )
}

function BoardEditor({
  logId,
  initial,
  spanDays,
  activities,
  timezone,
  actionsTarget,
}: {
  logId: string
  initial: StatisticsBoard
  spanDays?: number
  activities: string[]
  timezone: string
  actionsTarget: HTMLDivElement | null
}) {
  const editor = useStatisticsBoard(logId, initial)
  const { board, change, status } = editor
  const widgets = board.widgets ?? noWidgets
  const savedViewport = board.viewport
  const viewport = useMemo(
    () => ({
      x: savedViewport?.x ?? initialViewport.x,
      y: savedViewport?.y ?? initialViewport.y,
      zoom: savedViewport?.zoom ?? initialViewport.zoom,
    }),
    [savedViewport],
  )
  const results = useStatisticsResults(logId, board)
  const catalog = useQuery({
    queryKey: ["statistics-catalog", logId],
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) =>
      statisticsRequest(LogsService.getCatalog({ logId }), signal),
  })
  const canvas = useRef<HTMLDivElement>(null)
  const [dialog, setDialog] = useState<
    | { kind: "edit"; id: string }
    | { kind: "details"; id: string; key?: string }
    | { kind: "create"; widget: BoardExploreWidget }
  >()
  const editing =
    dialog?.kind === "edit"
      ? widgets.find((widget) => widget.id === dialog.id)
      : undefined
  const creating = dialog?.kind === "create" ? dialog.widget : undefined
  const explore = catalog.data?.explore
  const editingExplore = editing && explore && asExploreWidget(editing, explore)
  const selectedDetails =
    dialog?.kind === "details"
      ? widgets.find((widget) => widget.id === dialog.id)
      : undefined
  const detailResult =
    selectedDetails && !results.staleIds.has(selectedDetails.id)
      ? results.visible[selectedDetails.id]
      : undefined
  const settings = catalog.data?.widgets.find(
    (option) => option.type === editing?.type,
  )
  const filterCount = Object.values(board.filters ?? {}).filter(
    (value) => value != null,
  ).length
  const disabled = status.kind === "loading"
  const atLimit =
    catalog.data !== undefined && widgets.length >= catalog.data.max_widgets

  const canAddOverview =
    catalog.data &&
    catalog.data.max_widgets >= 3 &&
    catalog.data.widgets.some(({ type }) => type === "kpi") &&
    catalog.data.widgets.some(({ type }) => type === "case_duration_histogram")

  function canvasSize() {
    const element = canvas.current
    if (!element) return
    return {
      width: element.clientWidth,
      height:
        element.clientHeight -
        (element.querySelector(".pm-stat-footer")?.clientHeight ?? 0),
    }
  }

  function addOverview() {
    const size = canvasSize()
    if (!size || !catalog.data) return
    const cards = overviewWidgets(
      catalog.data.widgets,
      catalog.data.max_widgets,
      spanDays,
    )
    if (!cards.length) return
    const overview = explore
      ? cards.map((card) => asExploreWidget(card, explore) ?? card)
      : cards
    change((current) =>
      current.widgets?.length
        ? current
        : {
            ...current,
            ...arrangeWidgets(overview, size.width, size.height),
          },
    )
  }

  const [previousLayout, setPreviousLayout] = useState<{
    before: Widget[]
    after: Widget[]
    viewport: typeof viewport
  }>()
  const canUndo = previousLayout?.after === widgets
  function arrange() {
    const size = canvasSize()
    if (!size) return
    if (previousLayout && canUndo) {
      change((current) => ({
        ...current,
        widgets: previousLayout.before,
        viewport: previousLayout.viewport,
      }))
      setPreviousLayout(undefined)
      return
    }
    const arranged = arrangeWidgets(widgets, size.width, size.height)
    setPreviousLayout({ before: widgets, after: arranged.widgets, viewport })
    change((current) => ({ ...current, ...arranged }))
  }

  function add(card: Widget) {
    const size = canvasSize()
    if (!size || !catalog.data || atLimit) return
    const { widget, viewport: nextViewport } = placeWidget(
      card,
      widgets,
      viewport,
      size.width,
      size.height,
    )
    change((current) => ({
      ...current,
      viewport: canvas.current?.querySelector(".pm-stat-list")
        ? viewport
        : nextViewport,
      widgets: [...(current.widgets ?? []), widget],
    }))
    setDialog(undefined)
  }

  function updateLayouts(changes: LayoutChange[]) {
    const byId = new Map(changes.map(({ id, layout }) => [id, layout]))
    change((current) => {
      let modified = false
      const next = (current.widgets ?? []).map((widget) => {
        const updated = byId.get(widget.id)
        if (!updated) return widget
        const { layout } = widget
        const nextLayout = { ...layout, ...updated }
        if (
          nextLayout.x === layout.x &&
          nextLayout.y === layout.y &&
          nextLayout.width === layout.width &&
          nextLayout.height === layout.height
        ) {
          return widget
        }
        modified = true
        return { ...widget, layout: nextLayout }
      })
      return modified ? { ...current, widgets: next } : current
    })
  }

  return (
    <main className="pm-stat-screen" aria-label="Статистика журнала">
      {actionsTarget &&
        createPortal(
          <>
            <AnalysisMenu
              label="Фильтры"
              icon={<FiFilter />}
              panelLabel="Фильтры статистики"
              count={filterCount}
              disabled={disabled}
            >
              {(close) => (
                <GeneralFilters
                  logId={logId}
                  title="Фильтры статистики"
                  filters={board.filters ?? {}}
                  activities={activities}
                  attributeNames={catalog.data?.case_attributes}
                  attributeFields={explore?.fields}
                  close={close}
                  apply={(filters) => {
                    change((current) => ({ ...current, filters }))
                    close()
                  }}
                />
              )}
            </AnalysisMenu>
            <AnalysisMenu
              label="Добавить карточку"
              panelLabel="Каталог карточек"
              disabled={atLimit || disabled}
              icon={<FiPlus />}
            >
              {(close) => (
                <div className="pm-stat-catalog-panel">
                  {catalog.isError ? (
                    <Problem
                      error={catalog.error}
                      fallback="Не удалось загрузить каталог."
                      retry={() => catalog.refetch()}
                    />
                  ) : catalog.data ? (
                    <div className="pm-stat-catalog">
                      {explore && (
                        <>
                          <h3>Вид карточки</h3>
                          <div className="pm-stat-displays">
                            {explore.displays.map((display) => (
                              <button
                                className="pm-btn"
                                type="button"
                                key={display}
                                onClick={() => {
                                  close()
                                  setDialog({
                                    kind: "create",
                                    widget: exploreDraft(display, explore),
                                  })
                                }}
                              >
                                <WidgetIcon kind={display} />{" "}
                                {displayLabels[display]}
                              </button>
                            ))}
                          </div>
                          <h3>Готовые шаблоны</h3>
                          <button
                            type="button"
                            className="pm-btn"
                            onClick={() => {
                              close()
                              setDialog({
                                kind: "create",
                                widget: eventDynamicsTemplate(explore),
                              })
                            }}
                          >
                            <WidgetIcon kind="activity_frequency" /> Динамика
                            событий <FiPlus />
                          </button>
                          {explore.fields.some(
                            (field) => field.id === "segment.duration",
                          ) && (
                            <button
                              type="button"
                              className="pm-btn"
                              onClick={() => {
                                close()
                                setDialog({
                                  kind: "create",
                                  widget: routeSegmentTemplate(explore),
                                })
                              }}
                            >
                              <WidgetIcon kind="top_variants" /> Участок
                              маршрута <FiPlus />
                            </button>
                          )}
                        </>
                      )}
                      {catalog.data.widgets.map((option) => (
                        <button
                          type="button"
                          className="pm-btn"
                          key={option.type}
                          onClick={() => {
                            close()
                            const template =
                              explore && exploreTemplate(option.type, explore)
                            if (template) {
                              setDialog({ kind: "create", widget: template })
                            } else {
                              const widget = newWidget(option, {
                                x: 0,
                                y: 0,
                                width: 448,
                                height: 306,
                              })
                              if (widget) add(widget)
                            }
                          }}
                        >
                          <WidgetIcon
                            kind={
                              explore && option.type === "kpi"
                                ? "case_count"
                                : option.type
                            }
                          />{" "}
                          {explore && option.type === "kpi"
                            ? "Число экземпляров"
                            : widgetLabels[option.type]}{" "}
                          <FiPlus />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <output>Загружаем каталог…</output>
                  )}
                </div>
              )}
            </AnalysisMenu>
          </>,
          actionsTarget,
        )}
      {(status.kind === "error" ||
        status.kind === "conflict" ||
        results.isError) && (
        <div className="pm-stat-notices">
          {status.kind === "error" && (
            <Problem
              error={status.error}
              fallback="Не удалось сохранить холст."
              retry={editor.retrySave}
            />
          )}
          {status.kind === "conflict" && (
            <div className="pm-stat-conflict" role="alert">
              <span>
                Холст изменился в другой вкладке. Черновик остаётся на экране.
              </span>
              <button
                type="button"
                className="pm-btn"
                onClick={() => void editor.reloadSaved()}
              >
                Заменить черновик сохранённой версией
              </button>
            </div>
          )}
          {results.isError && (
            <Problem
              error={results.error}
              fallback="Не удалось рассчитать статистику."
              retry={() => results.refetch()}
            />
          )}
        </div>
      )}
      <div className="pm-stat-canvas" ref={canvas}>
        <StatisticsCanvas
          key={editor.layoutVersion}
          status={
            <output className="pm-stat-status">
              {atLimit
                ? `Достигнут лимит карточек · ${catalog.data?.max_widgets}`
                : status.kind === "saving"
                  ? "Сохраняем…"
                  : status.kind === "saved"
                    ? "Сохранено"
                    : status.kind === "loading"
                      ? "Загружаем версию…"
                      : ""}
              {results.staleIds.size > 0 && (
                <span className="pm-stat-refresh-status">
                  {results.isFetching
                    ? "Обновляем статистику…"
                    : "Показаны предыдущие данные"}
                </span>
              )}
            </output>
          }
          timezone={timezone}
          widgets={widgets}
          results={results.visible}
          fields={explore?.fields}
          staleIds={results.staleIds}
          calculationFailed={results.isError}
          viewport={viewport}
          disabled={disabled}
          edit={(id) => setDialog({ kind: "edit", id })}
          details={(id, key) => setDialog({ kind: "details", id, key })}
          arrange={arrange}
          canUndo={canUndo}
          updateLayouts={updateLayouts}
          updateViewport={(next) => {
            change((current) => {
              const previous = current.viewport ?? initialViewport
              return previous.x === next.x &&
                previous.y === next.y &&
                previous.zoom === next.zoom
                ? current
                : { ...current, viewport: next }
            })
          }}
        />
        {widgets.length === 0 && (
          <div className="pm-stat-empty">
            <span className="pm-stat-empty-icon">
              <FiBarChart2 />
            </span>
            <h2>Холст пока пуст</h2>
            <p>
              {canAddOverview
                ? "Начните с обзора процесса или добавьте график из каталога."
                : "Добавьте показатель или график из каталога."}
            </p>
            {canAddOverview && (
              <button
                type="button"
                className="pm-btn pm-primary"
                disabled={disabled}
                onClick={addOverview}
              >
                Добавить обзор процесса
              </button>
            )}
          </div>
        )}
      </div>
      {creating && explore && (
        <DetailDrawer
          title="Настроить график"
          onClose={() => setDialog(undefined)}
        >
          <div className="pm pm-stat-dialog">
            <ExploreSettings
              filters={board.filters ?? {}}
              logId={logId}
              widget={creating}
              catalog={explore}
              timezone={timezone}
              activities={activities}
              onSave={add}
            />
          </div>
        </DetailDrawer>
      )}
      {selectedDetails?.type === "explore" &&
        detailResult?.type === "explore" && (
          <ExploreDetails
            logId={logId}
            timezone={timezone}
            filters={board.filters ?? {}}
            widget={selectedDetails}
            data={detailResult.data}
            durationBins={
              selectedDetails.params.group?.kind === "bins" &&
              (explore?.fields.some(
                (field) =>
                  field.id === selectedDetails.params.group?.field &&
                  field.duration,
              ) ??
                false)
            }
            initialKey={dialog?.kind === "details" ? dialog.key : undefined}
            close={() => setDialog(undefined)}
          />
        )}
      {editing && (
        <DetailDrawer
          title="Настройки карточки"
          onClose={() => setDialog(undefined)}
        >
          <div className="pm pm-stat-dialog">
            {editingExplore && explore ? (
              <ExploreSettings
                filters={board.filters ?? {}}
                logId={logId}
                key={editing.id}
                widget={editingExplore}
                catalog={explore}
                timezone={timezone}
                activities={activities}
                onSave={(updated) => {
                  change((current) => ({
                    ...current,
                    widgets: current.widgets?.map((widget) =>
                      widget.id === updated.id
                        ? { ...updated, layout: widget.layout }
                        : widget,
                    ),
                  }))
                  setDialog(undefined)
                }}
                onRemove={() => {
                  change((current) => ({
                    ...current,
                    widgets: current.widgets?.filter(
                      (widget) => widget.id !== editing.id,
                    ),
                  }))
                  setDialog(undefined)
                }}
                duplicate={
                  atLimit
                    ? undefined
                    : (updated) => add({ ...updated, id: crypto.randomUUID() })
                }
              />
            ) : settings && editing.type !== "explore" ? (
              <WidgetSettings
                key={editing.id}
                widget={editing}
                catalog={settings}
                save={(updated) => {
                  change((current) => ({
                    ...current,
                    widgets: current.widgets?.map((widget) =>
                      widget.id === updated.id
                        ? { ...updated, layout: widget.layout }
                        : widget,
                    ),
                  }))
                  setDialog(undefined)
                }}
                remove={() => {
                  change((current) => ({
                    ...current,
                    widgets: current.widgets?.filter(
                      (widget) => widget.id !== editing.id,
                    ),
                  }))
                  setDialog(undefined)
                }}
              />
            ) : (
              <Problem
                error={catalog.error}
                fallback="Настройки карточки недоступны."
                retry={() => catalog.refetch()}
              />
            )}
          </div>
        </DetailDrawer>
      )}
    </main>
  )
}
