import { Badge, Flex, Table } from "@chakra-ui/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { z } from "zod"

import { type UserPublic, UsersService } from "@/client"
import AddUser from "@/components/Admin/AddUser"
import { UserActionsMenu } from "@/components/Common/UserActionsMenu"
import PendingUsers from "@/components/Pending/PendingUsers"
import { MiningHeader } from "@/components/ProcessMining/Shared"
import {
  PaginationItems,
  PaginationNextTrigger,
  PaginationPrevTrigger,
  PaginationRoot,
} from "@/components/ui/pagination.tsx"
import useAuth from "@/hooks/useAuth"

const usersSearchSchema = z.object({
  page: z.number().catch(1),
})

const PER_PAGE = 5

function getUsersQueryOptions({ page }: { page: number }) {
  return {
    queryFn: () =>
      UsersService.readUsers({ skip: (page - 1) * PER_PAGE, limit: PER_PAGE }),
    queryKey: ["users", { page }],
  }
}

export const Route = createFileRoute("/_layout/admin")({
  component: Admin,
  validateSearch: (search) => usersSearchSchema.parse(search),
})

function UsersTable() {
  const queryClient = useQueryClient()
  const currentUser = queryClient.getQueryData<UserPublic>(["currentUser"])
  const navigate = useNavigate({ from: Route.fullPath })
  const { page } = Route.useSearch()

  const { data, isLoading, isPlaceholderData } = useQuery({
    ...getUsersQueryOptions({ page }),
    placeholderData: (prevData) => prevData,
  })

  const setPage = (page: number) => {
    navigate({
      to: "/admin",
      search: (prev) => ({ ...prev, page }),
    })
  }

  const users = data?.data.slice(0, PER_PAGE) ?? []
  const count = data?.count ?? 0

  if (isLoading) {
    return <PendingUsers />
  }

  return (
    <>
      <Table.ScrollArea>
        <Table.Root size={{ base: "sm", md: "md" }}>
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader w="sm">Имя</Table.ColumnHeader>
              <Table.ColumnHeader w="sm">Email</Table.ColumnHeader>
              <Table.ColumnHeader w="sm">Роль</Table.ColumnHeader>
              <Table.ColumnHeader w="sm">Статус</Table.ColumnHeader>
              <Table.ColumnHeader w="sm">Действия</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {users?.map((user) => (
              <Table.Row key={user.id} opacity={isPlaceholderData ? 0.5 : 1}>
                <Table.Cell color={!user.full_name ? "gray" : "inherit"}>
                  {user.full_name || "—"}
                  {currentUser?.id === user.id && (
                    <Badge ml="1" colorScheme="teal">
                      Вы
                    </Badge>
                  )}
                </Table.Cell>
                <Table.Cell truncate maxW="sm">
                  {user.email}
                </Table.Cell>
                <Table.Cell>
                  {user.is_superuser ? "Администратор" : "Пользователь"}
                </Table.Cell>
                <Table.Cell>
                  {user.is_active ? "Активен" : "Неактивен"}
                </Table.Cell>
                <Table.Cell>
                  <UserActionsMenu
                    user={user}
                    disabled={currentUser?.id === user.id}
                  />
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>
      <Flex justifyContent="flex-end" mt={4}>
        <PaginationRoot
          count={count}
          pageSize={PER_PAGE}
          onPageChange={({ page }) => setPage(page)}
        >
          <Flex>
            <PaginationPrevTrigger />
            <PaginationItems />
            <PaginationNextTrigger />
          </Flex>
        </PaginationRoot>
      </Flex>
    </>
  )
}

function Admin() {
  const { user } = useAuth()
  return (
    <div className="pm">
      <MiningHeader />
      <main className="pm-page pm-account-page">
        <h1>Админка</h1>
        {user?.is_superuser ? (
          <section className="pm-card pm-account-card">
            <h2>Управление пользователями</h2>
            <AddUser />
            <UsersTable />
          </section>
        ) : user ? (
          <section className="pm-card pm-account-card">
            <p>Панель доступна администраторам.</p>
            <Link className="pm-btn pm-soft" to="/logs">
              К журналам
            </Link>
          </section>
        ) : (
          <output>Проверяем доступ…</output>
        )}
      </main>
    </div>
  )
}
