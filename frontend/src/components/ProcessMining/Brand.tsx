import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import "./mining.css"

export function Brand() {
  return (
    <Link viewTransition to="/" className="pm-brand">
      <svg
        viewBox="0 0 36 36"
        width="36"
        height="36"
        aria-hidden="true"
        fill="currentColor"
      >
        <path d="M2 10a8 8 0 0 1 8-8h16a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H10a8 8 0 0 1-8-8Z" />
        <path
          d="M10 24V14a4 4 0 0 1 4-4h10m-7 14v-3a4 4 0 0 1 4-4h3"
          stroke="var(--pm-on-primary)"
          strokeWidth="3.6"
          fill="none"
          strokeLinecap="round"
        />
        <circle cx="24" cy="24" r="2.3" fill="var(--pm-on-primary)" />
      </svg>
      Process Mining
    </Link>
  )
}

export function AuthPage({ children }: { children: ReactNode }) {
  return (
    <div className="pm pm-auth">
      <header className="pm-header">
        <Brand />
      </header>
      <main className="pm-auth-main">{children}</main>
    </div>
  )
}
