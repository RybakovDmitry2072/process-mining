import type { Layout } from "@/client"
import type { Widget } from "./state"

const gap = 16
const margin = 24
export const isMetric = (widget: Widget) =>
  widget.type === "kpi" || widget.display === "number"

// Only explicit layout actions change persisted positions. The phone list
// creates a desktop-sized board so it is still usable on a larger screen.
export function arrangeWidgets(
  widgets: Widget[],
  width: number,
  height: number,
) {
  const list = width <= 700
  const metrics = widgets.filter(isMetric)
  const charts = widgets.filter((widget) => !isMetric(widget))
  const zoom =
    !list && width >= 900 && charts.length >= 3
      ? Math.max(0.82, Math.min(1, width / 1080, height / 680))
      : 1
  const viewWidth = list ? 1280 : width / zoom
  const viewHeight = list ? 740 : height / zoom
  const available = Math.max(240, Math.min(1680, viewWidth - 2 * margin))
  const left = Math.max(margin, (viewWidth - available) / 2)
  const metricColumns = available >= 1032 ? 4 : available >= 496 ? 2 : 1
  const chartColumns =
    available >= 1290 && charts.length >= 5 ? 3 : available >= 760 ? 2 : 1
  let y = margin
  const layouts = new Map<string, Layout>()
  function place(items: Widget[], columns: number, rowHeight: number) {
    for (let i = 0; i < items.length; i += columns) {
      const row = items.slice(i, i + columns)
      const width = (available + gap) / row.length - gap
      row.forEach(({ id }, index) => {
        layouts.set(id, {
          x: left + index * (width + gap),
          y,
          width,
          height: rowHeight,
        })
      })
      y += rowHeight + gap
    }
  }
  place(metrics, metricColumns, 128)
  const rows = Math.max(1, Math.ceil(charts.length / chartColumns))
  const chartHeight = Math.floor((viewHeight - y - margin + gap) / rows) - gap
  place(
    charts,
    chartColumns,
    Math.max(236, Math.min(rows === 1 ? 410 : 390, chartHeight)),
  )
  return {
    widgets: widgets.map((widget) => ({
      ...widget,
      layout: layouts.get(widget.id) ?? widget.layout,
    })),
    viewport: { x: 0, y: 0, zoom },
  }
}

export function placeWidget(
  card: Widget,
  widgets: Widget[],
  viewport: { x: number; y: number; zoom: number },
  width: number,
  height: number,
) {
  const { zoom } = viewport
  const start = (margin - viewport.x) / zoom
  const top = (margin - viewport.y) / zoom
  const right = (width - margin - viewport.x) / zoom
  const w = Math.max(240, Math.min(isMetric(card) ? 320 : 448, right - start))
  const h = isMetric(card) ? 128 : 306
  const existing = widgets.map(({ layout }) => layout)
  const xs = [start, ...existing.map((r) => r.x + r.width + gap)].sort(
    (a, b) => a - b,
  )
  const ys = [top, ...existing.map((r) => r.y + r.height + gap)].sort(
    (a, b) => a - b,
  )
  for (const y of ys) {
    if (y < top) continue
    for (const x of xs) {
      if (x < start || (x !== start && x + w > right)) continue
      if (
        existing.some(
          (r) =>
            x < r.x + r.width + gap &&
            x + w + gap > r.x &&
            y < r.y + r.height + gap &&
            y + h + gap > r.y,
        )
      )
        continue
      return {
        widget: { ...card, layout: { x, y, width: w, height: h } },
        viewport:
          (y + h) * zoom + viewport.y > height - margin
            ? { ...viewport, y: margin - y * zoom }
            : viewport,
      }
    }
  }
  throw new Error("Не удалось разместить карточку.")
}
