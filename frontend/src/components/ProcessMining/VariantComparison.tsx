import type { VariantItem } from "@/client"
import { duration, number, percent } from "./model"

const labels = ["А", "Б"]

export function VariantComparison({
  variants,
  ids,
  total,
  close,
}: {
  variants: VariantItem[]
  ids: string[]
  total: number | undefined
  close: () => void
}) {
  const routes = ids.map((id) =>
    variants.find(({ variant_id }) => variant_id === id),
  )
  const [first, second] = routes
  const difference = first?.activities.findIndex(
    (activity, index) => activity !== second?.activities[index],
  )
  const common =
    difference != null && difference >= 0
      ? difference
      : Math.min(first?.activities.length ?? 0, second?.activities.length ?? 0)

  return (
    <section
      className="pm-side-content pm-route-comparison"
      aria-label="Сравнение маршрутов"
    >
      <div className="pm-section-heading">
        <h2>Сравнение маршрутов</h2>
        <button type="button" className="pm-btn pm-ghost" onClick={close}>
          Закрыть
        </button>
      </div>
      {first && second ? (
        <>
          <p>Совпадают начальные шаги · {number(common)}</p>
          <div className="pm-field-pair">
            {routes.map(
              (route, index) =>
                route && (
                  <div key={route.variant_id}>
                    <strong>Маршрут {labels[index]}</strong>
                    <p>
                      {number(route.case_count)} экз.
                      {total
                        ? ` · ${percent(route.case_count / total)} среза`
                        : ""}
                    </p>
                    <p>
                      Медиана ·{" "}
                      {duration(route.median_observed_duration_seconds)}
                    </p>
                    <p>
                      Шаг {common + 1} ·{" "}
                      {route.activities[common] ?? "Конец маршрута"}
                    </p>
                  </div>
                ),
            )}
          </div>
          {common > 0 && (
            <details>
              <summary>Общие начальные шаги</summary>
              <ol>
                {first.activities.slice(0, common).map((activity, index) => (
                  <li key={index}>{activity}</li>
                ))}
              </ol>
            </details>
          )}
          <details>
            <summary>Шаги после расхождения</summary>
            <div className="pm-field-pair">
              {routes.map(
                (route, index) =>
                  route && (
                    <div key={route.variant_id}>
                      <strong>Маршрут {labels[index]}</strong>
                      <ol start={common + 1}>
                        {route.activities
                          .slice(common)
                          .map((activity, step) => (
                            <li key={step}>{activity}</li>
                          ))}
                      </ol>
                    </div>
                  ),
              )}
            </div>
          </details>
        </>
      ) : (
        <p>Один из маршрутов отсутствует в текущем срезе.</p>
      )}
    </section>
  )
}
