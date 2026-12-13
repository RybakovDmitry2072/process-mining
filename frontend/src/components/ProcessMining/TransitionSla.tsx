import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import {
  type AnalysisFilters,
  LogsService,
  type TransitionSlaResult,
  type TransitionSlaRule,
} from "@/client"
import { duration, number } from "./model"
import { Problem } from "./Shared"

const MAX_TRANSITION_RULES = 100
const SECONDS_PER_HOUR = 3600

function sameTransition(a: TransitionSlaRule, b: TransitionSlaRule) {
  return a.from_activity === b.from_activity && a.to_activity === b.to_activity
}

function readRules(key: string): TransitionSlaRule[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    if (!Array.isArray(stored)) return []
    return stored
      .filter(
        (rule): rule is TransitionSlaRule =>
          rule != null &&
          typeof rule.from_activity === "string" &&
          rule.from_activity.trim() !== "" &&
          typeof rule.to_activity === "string" &&
          rule.to_activity.trim() !== "" &&
          typeof rule.threshold_seconds === "number" &&
          Number.isFinite(rule.threshold_seconds) &&
          rule.threshold_seconds >= 0,
      )
      .slice(0, MAX_TRANSITION_RULES)
  } catch {
    return []
  }
}

export function useTransitionSla(
  logId: string,
  filters: AnalysisFilters | undefined,
) {
  const key = `pm-transition-sla:${logId}`
  const [config, setConfig] = useState(() => ({ key, rules: readRules(key) }))
  const rules = config.key === key ? config.rules : readRules(key)
  const report = useQuery({
    queryKey: ["transition-sla", logId, filters, rules],
    queryFn: () =>
      LogsService.evaluateTransitionSla({
        logId,
        requestBody: { filters, rules },
      }),
    enabled: filters !== undefined && rules.length > 0,
    staleTime: Infinity,
  })
  function update(rule: TransitionSlaRule, remove = false) {
    const next = rules.filter((item) => !sameTransition(item, rule))
    if (!remove) next.push(rule)
    setConfig({ key, rules: next })
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // The current session can still use the configured rules.
    }
  }
  return {
    rules,
    report,
    update,
    canAdd: rules.length < MAX_TRANSITION_RULES,
  }
}

export function TransitionSla({
  source,
  target,
  rule,
  result,
  pending,
  error,
  retry,
  canAdd,
  save,
  remove,
  openBreaches,
}: {
  source: string
  target: string
  rule?: TransitionSlaRule
  result?: TransitionSlaResult
  pending: boolean
  error: unknown
  retry: () => void
  canAdd: boolean
  save: (rule: TransitionSlaRule) => void
  remove: (rule: TransitionSlaRule) => void
  openBreaches: (seconds: number) => void
}) {
  return (
    <section className="pm-edge-sla" aria-label="Допустимый интервал перехода">
      <form
        className="pm-inline"
        onSubmit={(event) => {
          event.preventDefault()
          const hours = new FormData(event.currentTarget).get("hours")
          const seconds = Number(hours) * SECONDS_PER_HOUR
          if (!hours || !Number.isFinite(seconds)) return
          save({
            from_activity: source,
            to_activity: target,
            threshold_seconds: seconds,
          })
        }}
      >
        <label className="pm-field">
          Порог, календарные часы
          <input
            name="hours"
            required
            type="number"
            min={0}
            step="any"
            defaultValue={rule ? rule.threshold_seconds / SECONDS_PER_HOUR : ""}
          />
        </label>
        <button type="submit" className="pm-btn" disabled={!rule && !canAdd}>
          Задать порог
        </button>
        {rule && (
          <button
            type="button"
            className="pm-btn pm-ghost"
            onClick={() => remove(rule)}
          >
            Удалить порог
          </button>
        )}
      </form>
      {rule && pending && <output>Проверяем порог…</output>}
      {rule && error != null && (
        <Problem
          error={error}
          fallback="Не удалось проверить порог."
          retry={retry}
        />
      )}
      {result && (
        <>
          <p>
            Порог {duration(result.threshold_seconds)} · Превышение в{" "}
            {number(result.breach_count)} из {number(result.occurrence_count)}{" "}
            переходов
          </p>
          <button
            type="button"
            className="pm-btn"
            disabled={result.breached_case_count === 0}
            onClick={() => openBreaches(result.threshold_seconds)}
          >
            Открыть экземпляры с превышением (
            {number(result.breached_case_count)})
          </button>
        </>
      )}
    </section>
  )
}
