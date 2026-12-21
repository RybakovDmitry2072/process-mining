import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  FiArrowLeft,
  FiCheckSquare,
  FiChevronDown,
  FiGitBranch,
  FiSliders,
} from "react-icons/fi"
import {
  type AnalysisFilters,
  LogsService,
  type PrecedenceRule,
  type TransitionFilter,
  type VariantFilters,
  type VariantItem,
} from "@/client"
import UserMenu from "@/components/Common/UserMenu"
import { AnalysisMenu } from "./AnalysisMenu"
import { Cases, Timeline } from "./Cases"
import { GeneralFilters } from "./GeneralFilters"
import { graphLayoutOptions, type LayoutDirection } from "./graphLayout"
import { MapMetricSwitch } from "./MapMetricSwitch"
import {
  type Analysis,
  analysisFilterChips,
  duration,
  edgeId,
  findLog,
  type GraphEdge,
  number,
  percent,
} from "./model"
import { PrecedenceCheck } from "./PrecedenceCheck"
import { type AppliedVariant, ProcessMap } from "./ProcessMap"
import { DetailDrawer, Problem } from "./Shared"
import { StatisticsBoardScreen } from "./statistics/StatisticsBoardScreen"
import { TransitionReview } from "./TransitionReview"
import { TransitionSla, useTransitionSla } from "./TransitionSla"
import { VariantComparison } from "./VariantComparison"
import { VariantPanel } from "./VariantPanel"

const VARIANT_PAGE_SIZE = 10
const VARIANT_SELECTION_PAGE_SIZE = 100
const MAP_DIRECTIONS = [
  { value: "horizontal", label: "Горизонтально" },
  { value: "vertical", label: "Вертикально" },
] as const

function readAppliedScenarios(key: string): [string, number][] | undefined {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null")
    if (!Array.isArray(saved)) return
    const valid = saved.filter(
      (entry): entry is [string, number] =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "string" &&
        entry[0].length > 0 &&
        Number.isSafeInteger(entry[1]) &&
        entry[1] > 0,
    )
    return valid.length || saved.length === 0 ? valid : undefined
  } catch {
    return undefined
  }
}

function numberScenarios(previous: Record<string, number>, ids: string[]) {
  const fresh = ids.filter((id) => previous[id] === undefined)
  if (!fresh.length) return previous
  const offset =
    Object.values(previous).reduce((max, value) => Math.max(max, value), 0) + 1
  return {
    ...previous,
    ...Object.fromEntries(fresh.map((id, i) => [id, offset + i])),
  }
}

function useLogAnalysis(
  logId: string,
  mapFilters: AnalysisFilters,
  visibleRoutes: string[] | undefined,
  comparing: boolean,
) {
  return useQuery({
    queryKey: ["log-analysis", logId, mapFilters, comparing],
    queryFn: async ({ signal }) => {
      const request = LogsService.analyzeLog({
        logId,
        requestBody: { filters: mapFilters, include_variants: true },
      })
      const cancel = () => request.cancel()
      signal.addEventListener("abort", cancel, { once: true })
      try {
        const data = (await request) as Analysis
        signal.throwIfAborted()
        return {
          data,
          filters: mapFilters,
          applied: visibleRoutes ?? [],
          comparing,
        }
      } finally {
        signal.removeEventListener("abort", cancel)
      }
    },
    staleTime: Infinity,
  })
}

export function AnalysisScreen({
  logId,
  statisticsOpen,
  setStatisticsOpen,
}: {
  logId: string
  statisticsOpen: boolean
  setStatisticsOpen: (open: boolean) => void
}) {
  const labelId = useId()
  const mapToolbarId = useId()
  const mapOptionsId = useId()
  const [analysisView, setView] = useState<"map" | "cases">("map")
  const [statisticsVisited, setStatisticsVisited] = useState(statisticsOpen)
  const view = statisticsOpen ? "statistics" : analysisView
  useEffect(() => {
    if (statisticsOpen) setStatisticsVisited(true)
  }, [statisticsOpen])
  const reviewPreferenceKey = `pm-transition-review-hidden:${logId}`
  const [reviewHidden, setReviewHidden] = useState(() => {
    try {
      return localStorage.getItem(reviewPreferenceKey) === "true"
    } catch {
      return false
    }
  })
  const layoutPreferenceKey = `pm-map-direction:${logId}`
  const [direction, setDirection] = useState<LayoutDirection>(() => {
    try {
      const saved = localStorage.getItem(layoutPreferenceKey)
      if (saved === "vertical" || saved === "horizontal") return saved
      return matchMedia("(max-width: 600px)").matches
        ? "vertical"
        : "horizontal"
    } catch {
      return "horizontal"
    }
  })
  const [focusFrequent, setFocusFrequent] = useState(false)
  const [mode, setMode] = useState<"frequency" | "time">("frequency")
  const [mapControlsVisible, setMapControlsVisible] = useState(true)
  const [activitiesRequested, setActivitiesRequested] = useState(false)
  const [filters, setFilters] = useState<AnalysisFilters>({})
  const [statisticsActions, setStatisticsActions] =
    useState<HTMLDivElement | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [scenariosOpen, setScenariosOpen] = useState(false)
  const [auxiliaryPanelOpen, setAuxiliaryPanelOpen] = useState(true)
  const [variantFilters, setVariantFilters] = useState<VariantFilters>({})
  const [variantPage, setVariantPage] = useState(1)
  const scenarioPreferenceKey = `pm-map-scenarios:${logId}`
  const [savedScenarios] = useState(() =>
    readAppliedScenarios(scenarioPreferenceKey),
  )
  const [applied, setApplied] = useState(() =>
    savedScenarios?.map(([id]) => id),
  )
  const [selected, setSelected] = useState(() => applied ?? [])
  const selectionRequest = useRef<AbortController | null>(null)
  const [selectingAll, setSelectingAll] = useState(false)
  const [selectionError, setSelectionError] = useState<unknown>()
  useEffect(() => () => selectionRequest.current?.abort(), [])
  const [compareIds, setCompareIds] = useState<string[]>()
  const [numbering, setNumbering] = useState<Record<string, number>>(() =>
    Object.fromEntries(savedScenarios ?? []),
  )
  const [variantDetail, setVariantDetail] = useState<VariantItem>()
  const [cameraTarget, setCameraTarget] = useState<string[]>()
  const [activeEdge, setActiveEdge] = useState<string>()
  const [pulse, setPulse] = useState(0)
  const [showUpdating, setShowUpdating] = useState(false)
  const [transition, setTransition] = useState<TransitionFilter>()
  const [precedence, setPrecedence] = useState<PrecedenceRule>()
  const [drilldownFilters, setDrilldownFilters] = useState<AnalysisFilters>()
  const [casePage, setCasePage] = useState(1)
  const [caseId, setCaseId] = useState<string>()

  const log = useQuery({
    queryKey: ["log", logId],
    queryFn: ({ signal }) => findLog(logId, signal),
    staleTime: Infinity,
  })
  const visibleRoutes = compareIds ?? applied
  const mapFilters = useMemo(
    () => ({
      ...filters,
      ...(visibleRoutes !== undefined && { variant_ids: visibleRoutes }),
    }),
    [filters, visibleRoutes],
  )
  const analysis = useLogAnalysis(
    logId,
    mapFilters,
    visibleRoutes,
    !!compareIds,
  )
  // Shares the active query when unfiltered, including after clearing filters.
  const fullAnalysis = useLogAnalysis(logId, {}, undefined, false)
  const layoutOptions = useMemo(
    () => graphLayoutOptions(analysis.data?.data, direction),
    [analysis.data, direction],
  )
  const layout = useQuery(layoutOptions)
  const allActivities = useQuery({
    queryKey: ["log-activities", logId],
    queryFn: async () =>
      (await LogsService.listActivities({ logId })).sort((a, b) =>
        a.localeCompare(b),
      ),
    enabled: activitiesRequested || statisticsOpen || rulesOpen,
    staleTime: Infinity,
  })
  function searchVariants(page: number, pageSize: number) {
    return LogsService.searchVariants({
      logId,
      requestBody: {
        filters,
        variant_filters: variantFilters,
        sort_by: "case_count",
        sort_order: "desc",
        page,
        page_size: pageSize,
      },
    })
  }

  const variants = useQuery({
    queryKey: ["log-variants", logId, filters, variantFilters, variantPage],
    queryFn: () => searchVariants(variantPage, VARIANT_PAGE_SIZE),
    staleTime: Infinity,
  })

  useEffect(() => {
    if (!variants.data?.items.length) return
    const ids = variants.data.items.map(({ variant_id }) => variant_id)
    setNumbering((previous) => numberScenarios(previous, ids))
  }, [variants.data])

  const currentFrame = useMemo(() => {
    if (!analysis.data || !layout.data) return
    const { data, ...scope } = analysis.data
    return {
      ...scope,
      graph: data.graph,
      summary: data.summary,
      frequent: data.variants?.[0],
      variants: data.variants ?? [],
      layout: layout.data,
      direction,
    }
  }, [analysis.data, direction, layout.data])

  const [lastFrame, setLastFrame] = useState<typeof currentFrame>()
  useEffect(() => {
    if (currentFrame) setLastFrame(currentFrame)
  }, [currentFrame])

  const frame = currentFrame ?? lastFrame
  const analysisError = analysis.error ?? layout.error
  const updating = (analysis.isFetching || layout.isFetching) && !!frame
  useEffect(() => {
    if (!updating) {
      setShowUpdating(false)
      return
    }
    const timer = window.setTimeout(() => setShowUpdating(true), 200)
    return () => window.clearTimeout(timer)
  }, [updating])

  const visibleApplied = frame?.applied
  const comparison = useMemo<AppliedVariant[]>(
    () =>
      visibleApplied?.map((id, index) => ({
        id,
        number: numbering[id] ?? index + 1,
        label: frame?.comparing ? ["А", "Б"][index] : undefined,
      })) ?? [],
    [visibleApplied, numbering, frame?.comparing],
  )
  const graph = frame?.graph
  const edge = graph?.edges.find(
    (candidate) => edgeId(candidate) === activeEdge,
  )
  const missingEdge = !!activeEdge && !!currentFrame && !edge
  const showingDetail = !!edge || missingEdge
  const hasAuxiliaryPanel = showingDetail || rulesOpen || !!compareIds
  const panelOpen = hasAuxiliaryPanel ? auxiliaryPanelOpen : scenariosOpen
  const source = graph?.nodes.find(({ id }) => id === edge?.source)?.label
  const target = graph?.nodes.find(({ id }) => id === edge?.target)?.label
  const sla = useTransitionSla(logId, frame?.filters)
  const slaRule = sla.rules.find(
    ({ from_activity, to_activity }) =>
      from_activity === source && to_activity === target,
  )
  const slaResult = sla.report.data?.find(
    ({ from_activity, to_activity }) =>
      from_activity === source && to_activity === target,
  )
  const filterChips = analysisFilterChips(filters)
  const showEdge = useCallback((item: GraphEdge) => {
    setActiveEdge(edgeId(item))
    setPulse((previous) => previous + 1)
    setAuxiliaryPanelOpen(true)
  }, [])

  function updateReviewVisibility(hidden: boolean) {
    setReviewHidden(hidden)
    try {
      if (hidden) localStorage.setItem(reviewPreferenceKey, "true")
      else localStorage.removeItem(reviewPreferenceKey)
    } catch {
      // The preference still applies while this journal is open.
    }
  }

  function updateDirection(next: LayoutDirection) {
    if (next === direction) return
    setDirection(next)
    setCameraTarget(undefined)
    try {
      localStorage.setItem(layoutPreferenceKey, next)
    } catch {
      // The selected layout still applies to the open journal.
    }
  }

  function applyFilters(next: AnalysisFilters) {
    cancelSelectAll()
    setFilters(next)
    setVariantPage(1)
    setCasePage(1)
    if (view === "cases") setDrilldownFilters(undefined)
  }

  function updateVariantFilters(next: VariantFilters) {
    cancelSelectAll()
    setVariantFilters(next)
    setVariantPage(1)
  }

  function cancelSelectAll() {
    selectionRequest.current?.abort()
    selectionRequest.current = null
    setSelectingAll(false)
    setSelectionError(undefined)
  }

  async function selectAll() {
    if (!variants.data || selectionRequest.current) return
    const controller = new AbortController()
    const { signal } = controller
    selectionRequest.current = controller
    setSelectingAll(true)
    setSelectionError(undefined)

    try {
      const { items, total } = variants.data
      const ids = new Set<string>()
      if (items.length === total) {
        for (const { variant_id } of items) ids.add(variant_id)
      } else {
        let lastPage = 1
        for (let page = 1; page <= lastPage; page++) {
          const request = searchVariants(page, VARIANT_SELECTION_PAGE_SIZE)
          const cancel = () => request.cancel()
          signal.addEventListener("abort", cancel, { once: true })
          try {
            const result = await request
            signal.throwIfAborted()
            lastPage = Math.ceil(result.total / result.page_size)
            for (const { variant_id } of result.items) ids.add(variant_id)
          } finally {
            signal.removeEventListener("abort", cancel)
          }
        }
      }
      const next = [...ids]
      setNumbering((previous) => numberScenarios(previous, next))
      setSelected(next)
    } catch (error) {
      if (!signal.aborted) setSelectionError(error)
    } finally {
      if (selectionRequest.current === controller) {
        selectionRequest.current = null
        setSelectingAll(false)
      }
    }
  }

  function applySelected() {
    setCompareIds(undefined)
    setFocusFrequent(false)
    setApplied(selected)
    try {
      const saved = selected.map((id, index) => [
        id,
        numbering[id] ?? index + 1,
      ])
      localStorage.setItem(scenarioPreferenceKey, JSON.stringify(saved))
    } catch {
      // The selected scenarios still apply until the journal is closed.
    }
    setTransition(undefined)
    setCasePage(1)
  }

  function openCases(next?: TransitionFilter) {
    setTransition(next)
    setPrecedence(undefined)
    setDrilldownFilters(next ? frame?.filters : undefined)
    setCasePage(1)
    setView("cases")
    if (statisticsOpen) setStatisticsOpen(false)
  }

  function openViolations(rule: PrecedenceRule) {
    setTransition(undefined)
    setPrecedence(rule)
    setDrilldownFilters(frame?.filters)
    setCasePage(1)
    setView("cases")
  }

  const mapControlsLabel = mapControlsVisible
    ? "Скрыть панель карты"
    : "Показать панель карты"
  const mapControlsToggle = (
    <button
      type="button"
      className="pm-map-panel-toggle"
      aria-label={mapControlsLabel}
      title={mapControlsLabel}
      aria-controls={frame ? `${mapToolbarId} ${mapOptionsId}` : mapToolbarId}
      aria-expanded={mapControlsVisible}
      onClick={() => setMapControlsVisible((visible) => !visible)}
    >
      <FiChevronDown aria-hidden="true" />
    </button>
  )

  return (
    <div
      className={`pm pm-analysis ${view === "cases" ? "pm-analysis-cases" : ""}`}
    >
      <header className="pm-header pm-analysis-header">
        <Link to="/logs" className="pm-back">
          <FiArrowLeft /> Журналы
        </Link>
        <strong className="pm-log-name" title={log.data?.file_name}>
          {log.data?.file_name ?? "Анализ журнала"}
        </strong>
        <fieldset className="pm-view-tabs" aria-label="Режим анализа">
          <button
            type="button"
            className="pm-btn"
            aria-pressed={view === "map"}
            onClick={() => {
              setView("map")
              if (statisticsOpen) setStatisticsOpen(false)
            }}
          >
            Карта
          </button>
          <button
            type="button"
            className="pm-btn"
            aria-pressed={view === "cases"}
            onClick={() => openCases()}
          >
            Экземпляры
          </button>
          <button
            type="button"
            className="pm-btn"
            aria-pressed={statisticsOpen}
            onClick={() => setStatisticsOpen(true)}
          >
            Статистика
          </button>
        </fieldset>
        <div className="pm-spacer" />
        {statisticsOpen ? (
          <div className="pm-stat-header-actions" ref={setStatisticsActions} />
        ) : (
          <AnalysisMenu
            label="Фильтры"
            panelLabel="Фильтры карты и экземпляров"
            count={filterChips.length}
            onOpen={() => setActivitiesRequested(true)}
          >
            {(close) => (
              <GeneralFilters
                logId={logId}
                key={JSON.stringify(filters)}
                title="Фильтры карты и экземпляров"
                presets
                close={close}
                filters={filters}
                activities={allActivities.data ?? []}
                apply={(next) => {
                  applyFilters(next)
                  close()
                }}
              />
            )}
          </AnalysisMenu>
        )}
        {view === "map" && (
          <button
            type="button"
            className="pm-btn"
            aria-expanded={panelOpen}
            onClick={() => {
              if (hasAuxiliaryPanel) setAuxiliaryPanelOpen(!auxiliaryPanelOpen)
              else setScenariosOpen(!scenariosOpen)
            }}
          >
            {hasAuxiliaryPanel
              ? auxiliaryPanelOpen
                ? "Свернуть панель"
                : "Показать панель"
              : scenariosOpen
                ? "Свернуть сценарии"
                : "Показать сценарии"}
          </button>
        )}
        <UserMenu />
      </header>
      {view !== "statistics" &&
        (filterChips.length > 0 || (updating && showUpdating)) && (
          <fieldset
            className="pm-analysis-filters-bar"
            aria-label="Применённые фильтры"
          >
            {filterChips.map(({ key, label }) => (
              <button
                type="button"
                className="pm-btn"
                key={key}
                aria-label={`Удалить фильтр «${label}»`}
                onClick={() => {
                  const next = { ...filters }
                  delete next[key]
                  applyFilters(next)
                }}
              >
                {label} ×
              </button>
            ))}
            {filterChips.length > 1 && (
              <button
                type="button"
                className="pm-btn pm-ghost"
                onClick={() => applyFilters({})}
              >
                Сбросить все
              </button>
            )}
            {updating && showUpdating && <output>Обновляем карту…</output>}
          </fieldset>
        )}
      <div className="pm-analysis-body" hidden={view !== "map"}>
        <main className="pm-map" aria-label="Карта процесса">
          <div
            className="pm-map-panel-row"
            id={mapToolbarId}
            inert={!mapControlsVisible}
          >
            <div className="pm-map-panel-content">
              <div className="pm-map-top">
                <span className="pm-map-caption">
                  На стрелках{" "}
                  <strong>
                    {mode === "frequency"
                      ? "число переходов"
                      : "медиана интервала"}
                  </strong>
                </span>
                <div className="pm-map-tabs">
                  <button
                    type="button"
                    className="pm-btn pm-ghost"
                    aria-label="Проверка правила"
                    aria-pressed={rulesOpen}
                    onClick={() => {
                      setRulesOpen(!rulesOpen)
                      if (!rulesOpen) setAuxiliaryPanelOpen(true)
                      setActiveEdge(undefined)
                    }}
                  >
                    <FiCheckSquare aria-hidden="true" />
                    <span className="pm-full-label">Проверка правила</span>
                    <span className="pm-short-label">Правило</span>
                  </button>
                  {frame?.frequent && (
                    <button
                      type="button"
                      className="pm-btn pm-ghost"
                      aria-label="Самый частый маршрут"
                      aria-pressed={focusFrequent}
                      onClick={() => setFocusFrequent(!focusFrequent)}
                      disabled={visibleRoutes !== undefined}
                      title={`${number(frame.frequent.case_count)} экземпляров · ${percent(frame.frequent.case_share)}`}
                    >
                      <FiGitBranch aria-hidden="true" />
                      <span className="pm-full-label">
                        Самый частый маршрут
                      </span>
                      <span className="pm-short-label">Частый путь</span>
                    </button>
                  )}

                  <MapMetricSwitch
                    time={mode === "time"}
                    timeLabel="Время между событиями"
                    onChange={(time) => setMode(time ? "time" : "frequency")}
                  />
                  <div className="pm-map-view-menu">
                    <AnalysisMenu
                      icon={<FiSliders aria-hidden="true" />}
                      label="Вид карты"
                      panelLabel="Настройки вида карты"
                    >
                      {(close) => (
                        <div className="pm-map-view-options">
                          <fieldset className="pm-map-directions">
                            <legend>Направление</legend>
                            {MAP_DIRECTIONS.map(({ value, label }) => (
                              <button
                                key={value}
                                type="button"
                                className="pm-btn pm-ghost"
                                aria-pressed={direction === value}
                                onClick={() => {
                                  updateDirection(value)
                                  close()
                                }}
                              >
                                {label}
                              </button>
                            ))}
                          </fieldset>

                          <button
                            type="button"
                            className="pm-btn pm-ghost"
                            onClick={() => {
                              updateReviewVisibility(!reviewHidden)
                              close()
                            }}
                          >
                            {reviewHidden
                              ? "Показать подсказку"
                              : "Скрыть подсказку"}
                          </button>
                        </div>
                      )}
                    </AnalysisMenu>
                  </div>
                </div>
              </div>
            </div>
          </div>
          {frame && !reviewHidden && (
            <TransitionReview
              graph={frame.graph}
              caseCount={frame.summary.case_count}
              dismiss={() => updateReviewVisibility(true)}
              showEdge={(edge) => {
                showEdge(edge)
                setCameraTarget([edge.source, edge.target])
              }}
              openCases={(edge, transition) => {
                showEdge(edge)
                openCases(transition)
              }}
            />
          )}
          {!frame && mapControlsToggle}
          {analysisError && (
            <div className={frame ? "pm-map-update-error" : "pm-map-message"}>
              <Problem
                error={analysisError}
                fallback="Не удалось построить карту."
                retry={() =>
                  analysis.isError ? analysis.refetch() : layout.refetch()
                }
              />
            </div>
          )}
          {!analysisError &&
            !frame &&
            (analysis.isPending || layout.isPending) && (
              <output className="pm-map-message">Строим карту…</output>
            )}
          {frame && (
            <>
              <ProcessMap
                graph={frame.graph}
                summary={frame.summary}
                fullGraph={fullAnalysis.data?.data.graph}
                layout={frame.layout}
                direction={frame.direction}
                comparison={comparison}
                cameraTarget={cameraTarget}
                mainRoute={frame.frequent?.activities}
                slaResults={sla.report.data}
                focusedRoute={
                  focusFrequent && visibleRoutes === undefined
                    ? frame.frequent?.activities
                    : undefined
                }
                mode={mode}
                optionsId={mapOptionsId}
                optionsHidden={!mapControlsVisible}
                optionsToggle={mapControlsToggle}
                activeEdge={activeEdge}
                pulse={pulse}
                showEdge={showEdge}
              />
              {!frame.graph.nodes.length && (
                <p className="pm-map-message">В этом срезе нет событий.</p>
              )}
            </>
          )}
        </main>
        <aside className="pm-analysis-side" inert={!panelOpen}>
          {rulesOpen && frame && !showingDetail && view !== "statistics" && (
            <PrecedenceCheck
              logId={logId}
              activities={allActivities.data ?? []}
              filters={frame.filters}
              openViolations={openViolations}
              close={() => setRulesOpen(false)}
            />
          )}
          {compareIds &&
            !showingDetail &&
            !rulesOpen &&
            (frame?.comparing &&
            frame.applied.every((id, i) => id === compareIds[i]) ? (
              <VariantComparison
                variants={frame.variants}
                ids={compareIds}
                total={variants.data?.summary.case_count}
                close={() => setCompareIds(undefined)}
              />
            ) : (
              <div className="pm-side-content">
                <output>
                  {analysisError
                    ? "Сравнение недоступно."
                    : "Сравниваем маршруты…"}
                </output>
                <button
                  type="button"
                  className="pm-btn"
                  onClick={() => setCompareIds(undefined)}
                >
                  Отмена
                </button>
              </div>
            ))}
          <div
            className="pm-variant-pane"
            hidden={showingDetail || !!compareIds || rulesOpen}
          >
            <VariantPanel
              data={variants.data}
              error={variants.error}
              pending={variants.isPending}
              retry={() => variants.refetch()}
              page={variantPage}
              setPage={setVariantPage}
              onFilter={updateVariantFilters}
              selected={selected}
              applied={applied}
              selectAll={selectAll}
              clearSelection={() => {
                setSelected([])
                setSelectionError(undefined)
              }}
              selectingAll={selectingAll}
              selectionError={selectionError}
              toggle={(id) =>
                setSelected((previous) =>
                  previous.includes(id)
                    ? previous.filter((item) => item !== id)
                    : [...previous, id],
                )
              }
              apply={applySelected}
              compare={() => {
                setActiveEdge(undefined)
                setCompareIds(selected)
                setAuxiliaryPanelOpen(true)
              }}
              open={setVariantDetail}
              numbering={numbering}
            />
          </div>
          {edge && source !== undefined && target !== undefined && (
            <section
              className="pm-side-content pm-edge-detail"
              aria-labelledby={labelId}
            >
              <div className="pm-section-heading">
                <h2 id={labelId}>Выбранный переход</h2>
                <button
                  type="button"
                  className="pm-btn pm-ghost"
                  onClick={() => setActiveEdge(undefined)}
                >
                  Закрыть
                </button>
              </div>
              <h3>
                {source} → {target}
              </h3>
              <dl className="pm-detail-enter" key={edgeId(edge)}>
                <div title="Одна заявка может пройти через переход несколько раз.">
                  <dt>Вхождения перехода</dt>
                  <dd>{number(edge.occurrence_count)}</dd>
                </div>
                <div>
                  <dt>Экземпляры</dt>
                  <dd>{number(edge.case_count)}</dd>
                </div>
                <div>
                  <dt title="Медиана по всем вхождениям. Интервал между отметками может включать ожидание и работу.">
                    Медиана интервала
                  </dt>
                  <dd>{duration(edge.median_interval_seconds)}</dd>
                </div>
              </dl>
              {!!edge.variant_ids?.length && (
                <p className="pm-hint">
                  Сценарии{" "}
                  {comparison
                    .filter(({ id }) => edge.variant_ids?.includes(id))
                    .map(({ number, label }) => label ?? `№${number}`)
                    .join(", ")}
                </p>
              )}
              <button
                type="button"
                className="pm-btn pm-primary"
                onClick={() =>
                  openCases({ from_activity: source, to_activity: target })
                }
              >
                Показать экземпляры
              </button>
              <TransitionSla
                key={`${edgeId(edge)}:${slaRule?.threshold_seconds ?? ""}`}
                source={source}
                target={target}
                rule={slaRule}
                result={slaResult}
                pending={sla.report.isFetching}
                error={sla.report.error}
                retry={() => void sla.report.refetch()}
                canAdd={sla.canAdd}
                save={sla.update}
                remove={(rule) => sla.update(rule, true)}
                openBreaches={(seconds) =>
                  openCases({
                    from_activity: source,
                    to_activity: target,
                    exceeds_seconds: seconds,
                  })
                }
              />
            </section>
          )}
          {missingEdge && (
            <section className="pm-side-content pm-edge-detail">
              <div className="pm-section-heading">
                <h2>Выбранный переход</h2>
                <button
                  type="button"
                  className="pm-btn pm-ghost"
                  onClick={() => setActiveEdge(undefined)}
                >
                  Закрыть
                </button>
              </div>
              <output>Переход отсутствует в текущем срезе.</output>
            </section>
          )}
        </aside>
      </div>
      {(statisticsVisited || statisticsOpen) && (
        <div className="pm-stat-view" hidden={!statisticsOpen}>
          <StatisticsBoardScreen
            logId={logId}
            firstEvent={log.data?.first_event_at}
            lastEvent={log.data?.last_event_at}
            timezone={log.data?.timezone}
            actionsTarget={statisticsOpen ? statisticsActions : null}
            activities={allActivities.data ?? []}
          />
        </div>
      )}
      {view === "cases" && (
        <Cases
          logId={logId}
          page={casePage}
          setPage={setCasePage}
          filters={drilldownFilters ?? mapFilters}
          timezone={log.data?.timezone ?? "UTC"}
          transition={transition}
          precedence={precedence}
          clearTransition={() => {
            setTransition(undefined)
            setPrecedence(undefined)
            setDrilldownFilters(undefined)
            setCasePage(1)
          }}
          openCase={setCaseId}
        />
      )}
      {variantDetail && (
        <DetailDrawer
          title={`Сценарий №${numbering[variantDetail.variant_id] ?? "…"}`}
          onClose={() => setVariantDetail(undefined)}
        >
          <div className="pm-inline pm-case-badges">
            <span className="pm-badge pm-soft">
              Шагов {number(variantDetail.activities.length)}
            </span>
            <span className="pm-badge pm-soft">
              {number(variantDetail.case_count)} экз. ·{" "}
              {percent(variantDetail.case_share)}
            </span>
            <span className="pm-badge pm-soft">
              {duration(variantDetail.median_observed_duration_seconds)}
            </span>
          </div>
          <h2>Последовательность действий</h2>
          <ol className="pm-chain">
            {variantDetail.activities.map((activity, index) => (
              <li key={index}>
                <span>{index + 1}</span>
                {activity}
              </li>
            ))}
          </ol>
        </DetailDrawer>
      )}
      {caseId && (
        <Timeline
          logId={logId}
          caseId={caseId}
          timezone={log.data?.timezone ?? "UTC"}
          transition={transition}
          precedence={precedence}
          close={() => setCaseId(undefined)}
        />
      )}
    </div>
  )
}
