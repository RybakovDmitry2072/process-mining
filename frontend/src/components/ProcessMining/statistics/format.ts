import type { BoardExploreWidget, ExploreGroup } from "@/client"

export const durationUnits = {
  second: { seconds: 1, label: "Секунды", suffix: "с" },
  minute: { seconds: 60, label: "Минуты", suffix: "мин" },
  hour: { seconds: 3600, label: "Часы", suffix: "ч" },
  day: { seconds: 86400, label: "Дни", suffix: "дн." },
} as const

export type FixedDurationUnit = keyof typeof durationUnits
export type DurationUnit = NonNullable<BoardExploreWidget["duration_unit"]>

export function automaticDurationUnit(seconds: number): FixedDurationUnit {
  const size = Math.abs(seconds)
  if (size >= 86400) return "day"
  if (size >= 3600) return "hour"
  if (size >= 60) return "minute"
  return "second"
}

const durationNumber = new Intl.NumberFormat("ru", {
  maximumSignificantDigits: 8,
})

export function durationAmount(value: number, unit: FixedDurationUnit) {
  return durationNumber.format(value / durationUnits[unit].seconds)
}

export function formatDuration(value: number, unit: FixedDurationUnit) {
  return `${durationAmount(value, unit)} ${durationUnits[unit].suffix}`
}

export function dateInputFormatter(timezone: string) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
}

export function localDateInput(
  formatter: Intl.DateTimeFormat,
  value?: string | null,
) {
  return value ? formatter.format(new Date(value)).replace(" ", "T") : ""
}

export function dateInputToInstant(
  formatter: Intl.DateTimeFormat,
  input: string,
  previous?: string | null,
) {
  if (!input) return null
  const wallTime = input.length === 16 ? `${input}:00` : input
  if (previous && localDateInput(formatter, previous) === wallTime)
    return previous
  const wall = Date.parse(`${wallTime}Z`)
  const day = 86_400_000
  // Probe both offsets near a clock change, then verify the local time round-trips.
  for (const probe of [wall - day, wall + day]) {
    const local = localDateInput(formatter, new Date(probe).toISOString())
    const offset = Date.parse(`${local}Z`) - probe
    const candidate = new Date(wall - offset).toISOString()
    if (localDateInput(formatter, candidate) === wallTime) return candidate
  }
  return undefined
}

export function stepLabel(step: NonNullable<ExploreGroup["step"]>) {
  if (step === "day") return "Сутки"
  if (step === "week") return "Неделя"
  if (step === "month") return "Месяц"
  if (step < 60) return `${step} с`
  if (step < 3600) return `${step / 60} мин`
  return `${step / 3600} ч`
}
