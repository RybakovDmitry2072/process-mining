import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { FiChevronDown } from "react-icons/fi"

export function AnalysisMenu({
  label,
  panelLabel,
  count,
  disabled,
  icon,
  footer,
  onOpen,
  children,
}: {
  label: string
  panelLabel: string
  count?: number
  disabled?: boolean
  icon?: ReactNode
  footer?: ReactNode
  onOpen?: () => void
  children: (close: () => void) => ReactNode
}) {
  const panelId = useId()
  const anchor = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [version, setVersion] = useState(0)

  const close = useCallback(() => {
    setOpen(false)
    trigger.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return
    const handleOutside = (event: PointerEvent) => {
      if (!event.composedPath().includes(anchor.current ?? document))
        setOpen(false)
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close()
    }
    document.addEventListener("pointerdown", handleOutside)
    document.addEventListener("keydown", handleEscape)
    return () => {
      document.removeEventListener("pointerdown", handleOutside)
      document.removeEventListener("keydown", handleEscape)
    }
  }, [open, close])

  return (
    <div className="pm-filter-anchor" ref={anchor}>
      <button
        type="button"
        className="pm-btn"
        ref={trigger}
        disabled={disabled}
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
        onClick={() => {
          if (open) close()
          else {
            setVersion((previous) => previous + 1)
            setOpen(true)
            onOpen?.()
          }
        }}
      >
        {icon}
        {label}
        {!!count && ` · ${count}`}
        <FiChevronDown />
      </button>
      <div
        id={panelId}
        role="dialog"
        aria-label={panelLabel}
        className="pm-filter-content"
        data-open={open}
        inert={!open}
      >
        <Fragment key={version}>{children(close)}</Fragment>
      </div>
      {footer}
    </div>
  )
}
