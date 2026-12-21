import { Button, Flex, Text } from "@chakra-ui/react"
import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import {
  FiAlertCircle,
  FiChevronLeft,
  FiChevronRight,
  FiX,
} from "react-icons/fi"
import UserMenu from "@/components/Common/UserMenu"
import {
  DrawerBackdrop,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
  DrawerRoot,
  DrawerTitle,
} from "@/components/ui/drawer"
import { Brand } from "./Brand"
import { errorMessage } from "./model"

export function MiningHeader() {
  return (
    <header className="pm-header pm-main-header">
      <Brand />
      <nav className="pm-main-nav" aria-label="Основная навигация">
        <Link viewTransition to="/logs" className="pm-main-nav-link">
          Журналы
        </Link>
        <Link viewTransition to="/data-models" className="pm-main-nav-link">
          Модели данных
        </Link>
      </nav>
      <div className="pm-spacer" />
      <UserMenu />
    </header>
  )
}

export function Problem({
  error,
  fallback,
  retry,
}: {
  error: unknown
  fallback: string
  retry?: () => void
}) {
  return (
    <Flex
      className="pm-problem"
      role="alert"
      gap="3"
      align="center"
      wrap="wrap"
    >
      <FiAlertCircle aria-hidden />
      <Text>{errorMessage(error, fallback)}</Text>
      {retry && (
        <Button size="xs" variant="outline" type="button" onClick={retry}>
          Повторить
        </Button>
      )}
    </Flex>
  )
}

export function Pager({
  page,
  size,
  total,
  onPage,
}: {
  page: number
  size: number
  total: number
  onPage: (page: number) => void
}) {
  const pages = Math.max(1, Math.ceil(total / size))
  return (
    <div className="pm-pager">
      <span>
        Страница {page} из {pages}
      </span>
      <div>
        <button
          type="button"
          className="pm-icon"
          aria-label="Предыдущая страница"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <FiChevronLeft />
        </button>
        <button
          type="button"
          className="pm-icon"
          aria-label="Следующая страница"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          <FiChevronRight />
        </button>
      </div>
    </div>
  )
}

export function DetailDrawer({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <DrawerRoot
      open
      placement="end"
      onOpenChange={({ open }) => {
        if (!open) onClose()
      }}
    >
      <DrawerBackdrop />
      <DrawerContent className="pm-detail-drawer" maxW="min(100vw, 520px)">
        <DrawerHeader className="pm-drawer-heading">
          <DrawerTitle>{title}</DrawerTitle>
          <button
            type="button"
            className="pm-icon"
            aria-label="Закрыть"
            onClick={onClose}
          >
            <FiX />
          </button>
        </DrawerHeader>
        <DrawerBody className="pm-drawer-body">{children}</DrawerBody>
      </DrawerContent>
    </DrawerRoot>
  )
}
