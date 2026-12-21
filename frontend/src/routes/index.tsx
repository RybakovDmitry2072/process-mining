import { createFileRoute, Link } from "@tanstack/react-router"
import { useRef } from "react"
import { FiArrowRight, FiChevronDown, FiPlayCircle, FiX } from "react-icons/fi"
import { Brand } from "@/components/ProcessMining/Brand"
import { SampleMap } from "@/components/ProcessMining/SampleMap"
import { useReveal } from "@/components/ProcessMining/useReveal"
import { isLoggedIn } from "@/hooks/useAuth"
import "@/components/ProcessMining/home.css"

export const Route = createFileRoute("/")({ component: Home })

const guide = [
  [
    "Подготовьте таблицу",
    "В каждой строке укажите одно событие. Для него нужны номер заявки, название действия и время события.",
  ],
  [
    "Сопоставьте колонки",
    "Откройте журналы, выберите «Импортировать журнал» и загрузите CSV или XLSX. Назначьте роли колонок и проверьте данные перед импортом.",
  ],
  [
    "Изучите карту",
    "Переключайтесь между частотой и временем. Нажмите на стрелку, чтобы посмотреть показатели перехода и открыть связанные экземпляры.",
  ],
]

function Home() {
  const help = useReveal()
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <div className="pm pm-home">
      <header className="pm-header">
        <Brand />
        <nav aria-label="Навигация">
          {isLoggedIn() ? (
            <Link viewTransition to="/logs" className="pm-btn">
              Журналы <FiArrowRight />
            </Link>
          ) : (
            <>
              <Link viewTransition to="/login" className="pm-login">
                Войти
              </Link>
              <Link viewTransition to="/signup" className="pm-btn">
                Регистрация
              </Link>
            </>
          )}
        </nav>
      </header>
      <main>
        <section className="pm-hero">
          <div className="pm-streams" aria-hidden="true" />
          <h1 className="pm-hero-title">
            <span>От журнала событий</span> <span>к карте процесса</span>
          </h1>
          <p className="pm-hero-description">
            Загрузите CSV или XLSX, сравните маршруты и найдите этапы, на
            которых процесс замедляется.
          </p>
          <div className="pm-hero-actions">
            <Link viewTransition to="/logs" className="pm-btn pm-primary">
              Открыть журналы <FiArrowRight aria-hidden="true" />
            </Link>
            <button
              type="button"
              className="pm-btn"
              aria-haspopup="dialog"
              onClick={() => dialog.current?.showModal()}
            >
              <FiPlayCircle aria-hidden="true" /> Как это работает
            </button>
          </div>
        </section>
        <SampleMap />
        <section ref={help} className="pm-help" aria-label="Работа с журналами">
          <h2>Работа с журналами</h2>
          {[
            [
              "Какие файлы можно загрузить?",
              "Подойдут CSV и XLSX до 10 МБ и 20 000 непустых строк. Для книги Excel выберите один лист. Первая строка должна содержать названия колонок.",
            ],
            [
              "Что означают числа на карте?",
              "В узлах показано число событий. На стрелках — количество переходов или медиана времени между соседними событиями. Этот интервал может включать ожидание.",
            ],
            [
              "Как найти повторные проверки?",
              "В фильтрах карты выберите «Повтор действия» и укажите нужную операцию. Во вкладке «Экземпляры» откройте заявку и проверьте хронологию событий.",
            ],
          ].map(([question, answer]) => (
            <details key={question}>
              <summary>
                {question}
                <FiChevronDown aria-hidden="true" />
              </summary>
              <p>{answer}</p>
            </details>
          ))}
        </section>
      </main>
      <dialog
        ref={dialog}
        className="pm-guide"
        aria-label="Как это работает"
        onPointerUp={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close()
        }}
      >
        <div>
          <div className="pm-section-heading">
            <h2>Как это работает</h2>
            <button
              type="button"
              className="pm-icon"
              aria-label="Закрыть"
              onClick={() => dialog.current?.close()}
            >
              <FiX />
            </button>
          </div>
          <ol>
            {guide.map(([title, text]) => (
              <li key={title}>
                <strong>{title}</strong>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          <Link viewTransition className="pm-btn pm-primary" to="/logs">
            Перейти к журналам <FiArrowRight />
          </Link>
        </div>
      </dialog>
    </div>
  )
}
