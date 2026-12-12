import { Button, Container, Flex, Heading, Table, Text } from "@chakra-ui/react"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"

import { LogsService } from "@/client"
import {
  PaginationItems,
  PaginationNextTrigger,
  PaginationPrevTrigger,
  PaginationRoot,
} from "@/components/ui/pagination"

const PAGE_SIZE = 20

export const Route = createFileRoute("/_layout/")({
  component: EventLogs,
})

function EventLogs() {
  const [page, setPage] = useState(1)
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ["logs", { page }],
    queryFn: () => LogsService.listLogs({ page, pageSize: PAGE_SIZE }),
    placeholderData: (previousData) => previousData,
  })

  return (
    <Container maxW="full" py={8}>
      <Heading as="h1" size="xl" mb={6}>
        Журналы событий
      </Heading>
      {isError ? (
        <Flex gap={3} align="center" role="alert">
          <Text>Не удалось загрузить журналы.</Text>
          <Button size="sm" loading={isFetching} onClick={() => refetch()}>
            Повторить
          </Button>
        </Flex>
      ) : !data ? (
        <Text role="status">Загрузка журналов…</Text>
      ) : data.total === 0 ? (
        <Text>Журналов пока нет.</Text>
      ) : (
        <>
          <Table.ScrollArea>
            <Table.Root aria-busy={isFetching}>
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>Файл</Table.ColumnHeader>
                  <Table.ColumnHeader>Лист</Table.ColumnHeader>
                  <Table.ColumnHeader>Экземпляры</Table.ColumnHeader>
                  <Table.ColumnHeader>События</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data.items.map((log) => (
                  <Table.Row key={log.log_id}>
                    <Table.Cell>{log.file_name}</Table.Cell>
                    <Table.Cell>{log.sheet_name ?? "—"}</Table.Cell>
                    <Table.Cell>{log.case_count}</Table.Cell>
                    <Table.Cell>{log.event_count}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Table.ScrollArea>
          {data.total > data.page_size && (
            <PaginationRoot
              count={data.total}
              page={page}
              pageSize={data.page_size}
              onPageChange={({ page }) => setPage(page)}
              mt={4}
            >
              <Flex justify="flex-end">
                <PaginationPrevTrigger />
                <PaginationItems />
                <PaginationNextTrigger />
              </Flex>
            </PaginationRoot>
          )}
        </>
      )}
    </Container>
  )
}
