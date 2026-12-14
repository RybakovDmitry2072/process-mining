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

  const remaining =
    Math.max(first?.activities.length ?? 0, second?.activities.length ?? 0) -
    common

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
          <p className="pm-hint">
            {common
              ? `Общих шагов в начале · ${number(common)}`
              : "Маршруты расходятся с первого шага."}
          </p>
          <table
            className="pm-comparison-table"
            aria-label="Сводка по маршрутам"
          >
            <thead>
              <tr>
                <td />
                {labels.map((label) => (
                  <th scope="col" key={label}>
                    Маршрут {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Экземпляры</th>
                {[first, second].map((route) => (
                  <td key={route.variant_id}>{number(route.case_count)}</td>
                ))}
              </tr>
              {!!total && (
                <tr>
                  <th scope="row">Доля среза</th>
                  {[first, second].map((route) => (
                    <td key={route.variant_id}>
                      {percent(route.case_count / total)}
                    </td>
                  ))}
                </tr>
              )}
              <tr>
                <th scope="row">Медиана</th>
                {[first, second].map((route) => (
                  <td key={route.variant_id}>
                    {duration(route.median_observed_duration_seconds)}
                  </td>
                ))}
              </tr>
              {remaining > 0 && (
                <tr className="pm-comparison-difference">
                  <th scope="row">Шаг {number(common + 1)}</th>
                  {[first, second].map((route) => (
                    <td key={route.variant_id}>
                      {route.activities[common] ?? "Конец маршрута"}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
          {common > 0 && (
            <details className="pm-comparison-details">
              <summary>Общие начальные шаги</summary>
              <ol>
                {first.activities.slice(0, common).map((activity, index) => (
                  <li key={index}>{activity}</li>
                ))}
              </ol>
            </details>
          )}
          {remaining > 0 && (
            <details className="pm-comparison-details">
              <summary>Шаги с точки расхождения</summary>
              <table
                className="pm-comparison-table pm-comparison-steps"
                aria-label="Шаги маршрутов с точки расхождения"
              >
                <thead>
                  <tr>
                    <th scope="col">№</th>
                    {labels.map((label) => (
                      <th scope="col" key={label}>
                        Маршрут {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: remaining }, (_, offset) => {
                    const step = common + offset
                    return (
                      <tr key={step}>
                        <th scope="row">{number(step + 1)}</th>
                        <td>{first.activities[step] ?? "—"}</td>
                        <td>{second.activities[step] ?? "—"}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </details>
          )}
        </>
      ) : (
        <p>Один из маршрутов отсутствует в текущем срезе.</p>
      )}
    </section>
  )
}
