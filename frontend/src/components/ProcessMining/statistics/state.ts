import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import {
  ApiError,
  type CancelablePromise,
  LogsService,
  type StatisticsBoard,
  type StatisticsQuery,
  type StatisticsResponse,
} from "@/client"

export type Widget = NonNullable<StatisticsBoard["widgets"]>[number]
export type WidgetResult = StatisticsResponse["widgets"][number]
export type WidgetRequest = StatisticsQuery["widgets"][number]

export const initialViewport = { x: 0, y: 0, zoom: 1 }

export const boardKey = (logId: string) => ["statistics-board", logId] as const

export async function statisticsRequest<T>(
  request: CancelablePromise<T>,
  signal: AbortSignal,
): Promise<T> {
  const cancel = () => request.cancel()
  if (signal.aborted) cancel()
  signal.addEventListener("abort", cancel, { once: true })
  try {
    return await request
  } finally {
    signal.removeEventListener("abort", cancel)
  }
}

function toWidgetRequest(widget: Widget): WidgetRequest {
  if (widget.type === "explore")
    return { id: widget.id, type: widget.type, params: widget.params }
  const { layout: _layout, display: _display, ...request } = widget
  return request
}

export function useStatisticsResults(logId: string, board: StatisticsBoard) {
  const client = useQueryClient()
  const filters = board.filters ?? {}
  const widgets = (board.widgets ?? []).map(toWidgetRequest)
  const resultKey = (widget: WidgetRequest) =>
    ["statistics-result", logId, filters, widget] as const

  const [lastResults, setLastResults] = useState<Record<string, WidgetResult>>(
    {},
  )
  const query = useQuery({
    queryKey: ["statistics-query", logId, filters, widgets],
    enabled: widgets.length > 0,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const results: Record<string, WidgetResult> = {}
      const missing = widgets.filter((widget) => {
        const previous = client.getQueryData<WidgetResult>(resultKey(widget))
        if (previous) results[widget.id] = previous
        return !previous
      })

      if (missing.length) {
        const response = await statisticsRequest(
          LogsService.calculateStatistics({
            logId,
            requestBody: { filters, widgets: missing },
          }),
          signal,
        )
        const byId = new Map(response.widgets.map((item) => [item.id, item]))
        for (const widget of missing) {
          const result = byId.get(widget.id)
          if (result?.type !== widget.type) {
            throw new Error("Сервер не вернул данные карточки.")
          }
          client.setQueryData(resultKey(widget), result)
          results[widget.id] = result
        }
      }
      return results
    },
  })
  useEffect(() => {
    if (query.data) setLastResults(query.data)
  }, [query.data])

  const visible: Record<string, WidgetResult> = {}
  const staleIds = new Set<string>()
  for (const widget of widgets) {
    const current =
      query.data?.[widget.id] ??
      client.getQueryData<WidgetResult>(resultKey(widget))
    if (current) {
      visible[widget.id] = current
      continue
    }

    const previous = lastResults[widget.id]
    if (previous?.type === widget.type) {
      visible[widget.id] = previous
      staleIds.add(widget.id)
    }
  }
  return { ...query, visible, staleIds }
}

type SaveStatus =
  | { kind: "idle" | "saving" | "saved" | "loading" }
  | { kind: "error" | "conflict"; error: unknown }

export function useStatisticsBoard(logId: string, initial: StatisticsBoard) {
  const client = useQueryClient()
  const [board, setBoard] = useState(initial)
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" })
  const [layoutVersion, setLayoutVersion] = useState(0)
  const draft = useRef(initial)
  const lastSaved = useRef(initial)
  const revision = useRef(initial.revision)
  const busy = useRef(false)
  const failed = useRef(false)
  const save = useMutation({
    mutationFn: (requestBody: StatisticsBoard) =>
      LogsService.putBoard({ logId, requestBody }),
  })

  async function persist() {
    if (busy.current || failed.current || draft.current === lastSaved.current)
      return
    busy.current = true
    setStatus({ kind: "saving" })
    try {
      while (draft.current !== lastSaved.current) {
        const snapshot = draft.current
        const saved = await save.mutateAsync({
          ...snapshot,
          revision: revision.current,
        })
        revision.current = saved.revision
        lastSaved.current = snapshot
        client.setQueryData(boardKey(logId), saved)
      }
      setStatus({ kind: "saved" })
    } catch (error) {
      failed.current = true
      setStatus({
        kind:
          error instanceof ApiError && error.status === 409
            ? "conflict"
            : "error",
        error,
      })
    } finally {
      busy.current = false
    }
  }

  function change(update: (current: StatisticsBoard) => StatisticsBoard) {
    const next = update(draft.current)
    if (next === draft.current) return
    draft.current = next
    setBoard(next)
    void persist()
  }

  function retrySave() {
    failed.current = false
    void persist()
  }

  async function reloadSaved() {
    if (busy.current) return
    busy.current = true
    setStatus({ kind: "loading" })
    try {
      const saved = await LogsService.getBoard({ logId })
      revision.current = saved.revision
      lastSaved.current = saved
      draft.current = saved
      failed.current = false
      client.setQueryData(boardKey(logId), saved)
      setBoard(saved)
      setLayoutVersion((version) => version + 1)
      setStatus({ kind: "idle" })
    } catch (error) {
      setStatus({ kind: "conflict", error })
    } finally {
      busy.current = false
    }
  }

  return { board, status, layoutVersion, change, retrySave, reloadSaved }
}
