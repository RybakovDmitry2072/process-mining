import { Button } from "@chakra-ui/react"
import { Link } from "@tanstack/react-router"
import { FiLogOut, FiUser, FiUsers } from "react-icons/fi"

import useAuth from "@/hooks/useAuth"
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from "../ui/menu"

export default function UserMenu() {
  const { user, logout } = useAuth()
  const initials = (
    user?.full_name
      ?.trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("") ||
    user?.email.slice(0, 2) ||
    "PM"
  ).toUpperCase()

  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <Button
          data-testid="user-menu"
          className="pm-avatar"
          aria-label="Меню пользователя"
        >
          {initials}
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuItem asChild value="user-settings" gap={2}>
          <Link to="/settings">
            <FiUser aria-hidden="true" /> Мой профиль
          </Link>
        </MenuItem>
        {user?.is_superuser && (
          <MenuItem asChild value="admin" gap={2}>
            <Link to="/admin" search={{ page: 1 }}>
              <FiUsers aria-hidden="true" /> Админка
            </Link>
          </MenuItem>
        )}
        <MenuItem value="logout" gap={2} onClick={logout}>
          <FiLogOut aria-hidden="true" /> Выйти
        </MenuItem>
      </MenuContent>
    </MenuRoot>
  )
}
