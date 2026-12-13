import { createFileRoute, Link } from "@tanstack/react-router"
import { FiArrowRight } from "react-icons/fi"
import "@/components/ProcessMining/mining.css"

export const Route = createFileRoute("/")({ component: Home })

function Home() {
  return (
    <div className="pm pm-home">
      <header className="pm-header">
        <Link to="/" className="pm-brand">
          <span aria-hidden="true">PM</span> Process Mining
        </Link>
      </header>
      <main className="pm-hero">
        <div>
          <h1 className="pm-hero-title">
            Посмотрите, как на самом деле устроены процессы
          </h1>
          <p className="pm-hero-description">
            Загрузите журнал событий, сравните сценарии и проследите каждый
            переход до конкретного экземпляра.
          </p>
          <Link to="/logs" className="pm-btn pm-primary">
            Открыть журналы <FiArrowRight aria-hidden="true" />
          </Link>
        </div>
        <div className="pm-hero-visual" aria-hidden="true">
          <span>Регистрация</span>
          <FiArrowRight />
          <span>Проверка</span>
          <FiArrowRight />
          <span>Решение</span>
        </div>
      </main>
    </div>
  )
}
