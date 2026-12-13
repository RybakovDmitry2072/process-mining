import { Tabs } from "@chakra-ui/react"
import { createFileRoute } from "@tanstack/react-router"
import { FiMoon, FiSun } from "react-icons/fi"

import { MiningHeader } from "@/components/ProcessMining/Shared"
import ChangePassword from "@/components/UserSettings/ChangePassword"
import UserInformation from "@/components/UserSettings/UserInformation"
import { useColorMode } from "@/components/ui/color-mode"
import useAuth from "@/hooks/useAuth"

const tabsConfig = [
  { value: "my-profile", title: "Личные данные", component: UserInformation },
  { value: "password", title: "Пароль", component: ChangePassword },
]

export const Route = createFileRoute("/_layout/settings")({
  component: UserSettings,
})

function UserSettings() {
  const { user: currentUser } = useAuth()
  const { colorMode, toggleColorMode } = useColorMode()
  const dark = colorMode === "dark"

  return (
    <div className="pm">
      <MiningHeader />
      <main className="pm-page pm-account-page">
        <div className="pm-account-toolbar">
          <h1>Мой профиль</h1>
          <button type="button" className="pm-btn" onClick={toggleColorMode}>
            {dark ? <FiSun aria-hidden /> : <FiMoon aria-hidden />}
            {dark ? "Светлая тема" : "Тёмная тема"}
          </button>
        </div>
        {currentUser ? (
          <section className="pm-card pm-account-card">
            <Tabs.Root defaultValue="my-profile" variant="subtle">
              <Tabs.List>
                {tabsConfig.map((tab) => (
                  <Tabs.Trigger key={tab.value} value={tab.value}>
                    {tab.title}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
              {tabsConfig.map((tab) => (
                <Tabs.Content key={tab.value} value={tab.value}>
                  <tab.component />
                </Tabs.Content>
              ))}
            </Tabs.Root>
          </section>
        ) : (
          <output>Загружаем профиль…</output>
        )}
      </main>
    </div>
  )
}
