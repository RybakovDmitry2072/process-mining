import { Tabs } from "@chakra-ui/react"
import { createFileRoute } from "@tanstack/react-router"

import { MiningHeader } from "@/components/ProcessMining/Shared"
import ChangePassword from "@/components/UserSettings/ChangePassword"
import UserInformation from "@/components/UserSettings/UserInformation"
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

  return (
    <div className="pm">
      <MiningHeader />
      <main className="pm-page pm-account-page">
        <h1>Мой профиль</h1>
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
