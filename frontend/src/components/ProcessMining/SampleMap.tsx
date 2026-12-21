import { useEffect, useRef, useState } from "react"
import {
  FiCheckCircle,
  FiEdit3,
  FiFileText,
  FiGitBranch,
  FiRotateCcw,
  FiSearch,
  FiUserCheck,
} from "react-icons/fi"

import { MapMetricSwitch } from "./MapMetricSwitch"

const steps = [
  {
    name: "Регистрация",
    icon: FiFileText,
    count: "1 248",
    description: "В журнале 1 248 заявок. Каждая начинается с регистрации.",
  },
  {
    name: "Проверка",
    icon: FiSearch,
    count: "1 248",
    description:
      "После проверки 1 064 заявки сразу перешли на согласование, ещё 184 потребовали доработки.",
  },
  {
    name: "Согласование",
    icon: FiUserCheck,
    count: "1 248",
    description:
      "Оба маршрута сходятся на согласовании. Через него прошли все 1 248 заявок.",
  },
  {
    name: "Завершение",
    icon: FiCheckCircle,
    count: "1 248",
    description:
      "Все 1 248 заявок завершены. Медиана времени после согласования — 15 минут.",
  },
  {
    name: "Доработка",
    icon: FiEdit3,
    count: "184",
    description:
      "На доработку ушли 184 заявки из 1 248. Медианное время от доработки до согласования — 4 часа.",
  },
]

const links = [
  ["M120 87H440", "M95 40V150", "1 248", "12 мин"],
  ["M440 87H760", "M95 150V260", "1 064", "32 мин"],
  ["M760 87H1080", "M95 260V370", "1 248", "15 мин"],
  [
    "M440 87V188 Q440 214 466 214H600",
    "M95 150H274 Q292 150 292 168V205",
    "184",
    "48 мин",
  ],
  [
    "M600 214H734 Q760 214 760 188V87",
    "M292 205V242 Q292 260 274 260H95",
    "184",
    "4 ч",
  ],
]

export function SampleMap() {
  const [time, setTime] = useState(false)
  const [selected, setSelected] = useState<number>()
  const [run, setRun] = useState(0)
  const readout = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const text = readout.current
    if (selected === undefined || !text) return
    const overflow =
      text.getBoundingClientRect().bottom + 16 - window.innerHeight
    if (overflow > 0) {
      window.scrollBy({
        top: overflow,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      })
    }
  }, [selected])
  return (
    <section className="pm-example" aria-label="Пример карты процесса">
      <div className="pm-example-bar">
        <h2>
          <FiGitBranch aria-hidden="true" /> Обработка заявок
        </h2>
        <span>Пример данных</span>
        <MapMetricSwitch time={time} onChange={setTime} />
        <button
          className="pm-icon"
          type="button"
          title="Повторить анимацию"
          aria-label="Повторить анимацию"
          onClick={() => setRun((n) => n + 1)}
        >
          <FiRotateCcw />
        </button>
      </div>
      <div className="pm-example-canvas" data-replay={run > 0} key={run}>
        {["1200 300", "400 410"].map((size, index) => (
          <svg
            key={size}
            className={index ? "pm-narrow" : "pm-wide"}
            aria-hidden="true"
            viewBox={`0 0 ${size}`}
            preserveAspectRatio="none"
          >
            {links.map((link) => (
              <path key={link[0]} pathLength="1" d={link[index]} />
            ))}
          </svg>
        ))}
        {links.map(([path, , count, interval]) => (
          <div key={path} className="pm-link-value">
            <span key={String(time)}>{time ? interval : count}</span>
          </div>
        ))}
        {steps.map(({ name, icon: Icon, count }, index) => (
          <button
            type="button"
            className="pm-step pm-map-card"
            key={name}
            aria-pressed={selected === index}
            onClick={() => setSelected(selected === index ? undefined : index)}
          >
            <Icon aria-hidden="true" />
            <span>
              {name}
              <strong>{count}</strong>
            </span>
          </button>
        ))}
      </div>
      <div className="pm-example-readout" aria-live="polite">
        <div>
          <p ref={readout} key={selected}>
            {selected !== undefined && steps[selected].description}
          </p>
        </div>
      </div>
    </section>
  )
}
