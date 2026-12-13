import { useMemo } from "react"
import { FiX } from "react-icons/fi"
import type { TransitionFilter } from "@/client"
import {
  type Analysis,
  duration,
  edgeId,
  type GraphEdge,
  number,
} from "./model"

const MIN_REVIEW_CASES = 3

export function TransitionReview({
  graph,
  caseCount,
  dismiss,
  showEdge,
  openCases,
}: {
  graph: Analysis["graph"]
  caseCount: number
  dismiss: () => void
  showEdge: (edge: GraphEdge) => void
  openCases: (edge: GraphEdge, transition: TransitionFilter) => void
}) {
  const review = useMemo(
    () =>
      graph.edges
        .filter((edge) => edge.case_count >= MIN_REVIEW_CASES)
        .sort(
          (a, b) =>
            b.median_interval_seconds - a.median_interval_seconds ||
            b.case_count - a.case_count ||
            edgeId(a).localeCompare(edgeId(b)),
        )[0],
    [graph],
  )
  if (!graph.edges.length) return null
  const source = graph.nodes.find(({ id }) => id === review?.source)?.label
  const target = graph.nodes.find(({ id }) => id === review?.target)?.label
  return (
    <section className="pm-map-review" aria-label="Переход для проверки">
      <div className="pm-map-review-heading">
        {review && source !== undefined && target !== undefined ? (
          <strong>
            Переход для проверки · {source} → {target}
          </strong>
        ) : (
          <p className="pm-hint">
            Для проверки нужен переход с {MIN_REVIEW_CASES} или более
            экземплярами.
          </p>
        )}
        <button
          type="button"
          className="pm-icon pm-map-review-close"
          aria-label="Скрыть подсказку"
          title="Скрыть подсказку"
          onClick={dismiss}
        >
          <FiX aria-hidden />
        </button>
      </div>
      {review && source !== undefined && target !== undefined && (
        <div className="pm-map-review-body">
          <div className="pm-hint">
            Медиана {duration(review.median_interval_seconds)} · Переходов{" "}
            {number(review.occurrence_count)} · {number(review.case_count)} из{" "}
            {number(caseCount)} экземпляров
          </div>
          <div className="pm-inline">
            <button
              type="button"
              className="pm-btn"
              onClick={() => showEdge(review)}
            >
              Показать переход
            </button>
            <button
              type="button"
              className="pm-btn"
              onClick={() =>
                openCases(review, {
                  from_activity: source,
                  to_activity: target,
                })
              }
            >
              Открыть экземпляры
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
