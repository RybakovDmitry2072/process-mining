import type { ExploreGroup, ExploreInterval } from "@/client"

export const durationUnits = {
  second: { seconds: 1, label: "Секунды", suffix: "с" },
  minute: { seconds: 60, label: "Минуты", suffix: "мин" },
  hour: { seconds: 3600, label: "Часы", suffix: "ч" },
  day: { seconds: 86400, label: "Дни", suffix: "дн." },
} as const

export const intervalUnits = {
  ...durationUnits,
  week: { seconds: 604800, label: "Недели", suffix: "нед." },
  month: { seconds: 0, label: "Месяцы", suffix: "мес." },
} satisfies Record<
  ExploreInterval["unit"],
  { seconds: number; label: string; suffix: string }
>

export const intervalPresets: ExploreInterval[] = [
  { amount: 15, unit: "second" },
  { amount: 30, unit: "second" },
  { amount: 1, unit: "minute" },
  { amount: 15, unit: "minute" },
  { amount: 1, unit: "hour" },
  { amount: 1, unit: "day" },
]

const maxSeconds = 3_153_600_000
const calendarLimits = { day: 36500, week: 5200, month: 1200 }

export function isCalendarUnit(
  unit: ExploreInterval["unit"],
): unit is keyof typeof calendarLimits {
  return unit === "day" || unit === "week" || unit === "month"
}

export function groupInterval(
  group: ExploreGroup,
): ExploreInterval | undefined {
  if (group.interval) return group.interval
  if (typeof group.step === "string") return { amount: 1, unit: group.step }
  const seconds = group.step ?? group.bin_width_seconds
  if (typeof seconds !== "number") return undefined

  const units = ["day", "hour", "minute", "second"] as const
  const unit =
    units.find((unit) => seconds % intervalUnits[unit].seconds === 0) ??
    "second"
  return { amount: seconds / intervalUnits[unit].seconds, unit }
}

export function intervalLabel({ amount, unit }: ExploreInterval) {
  return `${amount.toLocaleString("ru")} ${intervalUnits[unit].suffix}`
}

export function intervalError(group: ExploreGroup | null | undefined) {
  if (!group || !group.interval) return ""
  const { amount, unit } = group.interval
  if (!Number.isFinite(amount) || amount <= 0)
    return "Укажи положительную ширину интервала."
  if (group.kind === "time" && isCalendarUnit(unit)) {
    return Number.isInteger(amount) && amount <= calendarLimits[unit]
      ? ""
      : "Укажи целое число календарных интервалов в пределах 100 лет."
  }
  const seconds = amount * intervalUnits[unit].seconds
  const rounded = Math.round(seconds)
  return rounded >= 1 &&
    rounded <= maxSeconds &&
    Math.abs(rounded - seconds) <= 1e-8
    ? ""
    : "Ширина интервала должна составлять целое число секунд в пределах 100 лет."
}

export function withGroupInterval(
  group: ExploreGroup,
  interval: ExploreInterval | null,
): ExploreGroup {
  return { ...group, interval, step: null, bin_width_seconds: null }
}
