import { expect, type Page, test } from "@playwright/test"
import type { StatisticsBoard, StatisticsQuery } from "../src/client/types.gen"

test.use({ storageState: { cookies: [], origins: [] } })

const logId = "250e2c70-2709-4cec-9f75-c16fd4629f29"
const catalog = {
  max_widgets: 24,
  case_attributes: ["Отдел"],
  widgets: [
    {
      type: "case_starts",
      displays: ["line", "bar"],
      params: { interval: { values: ["day", "week", "month"] } },
    },
    { type: "case_duration_histogram", displays: ["bar"], params: {} },
    {
      type: "kpi",
      displays: ["number"],
      params: { metric: { values: ["case_count", "median_duration"] } },
    },
  ],
}

async function setup(page: Page, withExplorer = false) {
  let board: StatisticsBoard = {
    revision: 0,
    filters: {},
    widgets: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  }
  let forceConflict = false
  let filteredResponse: Promise<void> | undefined
  const queries: StatisticsQuery[] = []
  await page.addInitScript(() =>
    localStorage.setItem("access_token", "statistics-test"),
  )
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url())
    const method = route.request().method()
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
      "access-control-allow-headers": "authorization,content-type",
    }
    const reply = (json: unknown, status = 200) =>
      route.fulfill({ json, status, headers })
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers })
    } else if (pathname.endsWith("/statistics/catalog")) {
      await reply(
        withExplorer
          ? {
              ...catalog,
              explore: {
                displays: [
                  "number",
                  "line",
                  "bar",
                  "horizontal_bar",
                  "histogram",
                  "table",
                ],
                intervals: [1, 5, 10, 15, 30, "day", "week", "month"],
                fields: [
                  {
                    id: "case.start",
                    label: "Начало экземпляра",
                    kind: "datetime",
                    operators: ["gte"],
                    sources: ["cases", "events", "transitions"],
                  },
                  {
                    id: "event.time",
                    label: "Время события",
                    kind: "datetime",
                    operators: ["gte"],
                    sources: ["events"],
                  },
                  {
                    id: "event.activity",
                    label: "Операция события",
                    kind: "text",
                    operators: ["eq"],
                    sources: ["events"],
                  },
                ],
              },
            }
          : catalog,
      )
    } else if (pathname.endsWith("/statistics/board")) {
      if (method === "GET") return reply(board)
      const update = route.request().postDataJSON() as StatisticsBoard
      if (forceConflict || update.revision !== board.revision) {
        return reply(
          { code: "revision_conflict", message: "Версия холста изменилась." },
          409,
        )
      }
      board = { ...update, revision: board.revision + 1 }
      await reply(board)
    } else if (pathname.endsWith("/statistics/query")) {
      const query = route.request().postDataJSON() as StatisticsQuery
      queries.push(query)
      if (query.filters?.date_from) await filteredResponse
      await reply({
        timezone: "Europe/Moscow",
        widgets: query.widgets.map((widget) => ({
          id: widget.id,
          type: widget.type,
          data:
            widget.type === "case_starts"
              ? {
                  interval: widget.params?.interval ?? "week",
                  points: query.filters?.date_from
                    ? []
                    : widget.params?.interval === "day"
                      ? Array.from({ length: 28 }, (_, index) => ({
                          period_start: `2026-12-${String(index + 1).padStart(2, "0")}`,
                          case_count: index + 1,
                        }))
                      : [
                          { period_start: "2026-12-07", case_count: 7 },
                          { period_start: "2026-12-14", case_count: 4 },
                        ],
                }
              : widget.type === "explore"
                ? {
                    unit: "count",
                    rows: [
                      {
                        key: "t_example",
                        label: "2026-12-11T14:20:00+03:00",
                        value: 2,
                        observation_count: 2,
                        case_count: 1,
                        period_start: "2026-12-11T14:20:00+03:00",
                        period_end: "2026-12-11T14:20:10+03:00",
                      },
                    ],
                  }
                : widget.type === "case_duration_histogram"
                  ? {
                      bins: [
                        { from_seconds: 0, to_seconds: 1800, case_count: 11 },
                      ],
                    }
                  : widget.type === "kpi" &&
                      widget.params?.metric === "median_duration"
                    ? {
                        metric: "median_duration",
                        unit: "seconds",
                        value: 1800,
                      }
                    : { metric: "case_count", unit: "count", value: 11 },
        })),
      })
    } else if (pathname.endsWith("/statistics/drill")) {
      await reply({ items: ["001"], total: 1, page: 1, page_size: 20 })
    } else if (pathname.endsWith("/activities")) {
      await reply(["Создан"])
    } else if (pathname.endsWith("/analysis")) {
      await reply({
        summary: { event_count: 7, case_count: 7, variant_count: 1 },
        graph: {
          nodes: [
            { id: "created", label: "Создан", event_count: 7, case_count: 7 },
          ],
          edges: [],
        },
        variants: [],
      })
    } else if (pathname.endsWith("/variants/search")) {
      await reply({
        summary: { case_count: 7, variant_count: 0 },
        page: 1,
        page_size: 10,
        total: 0,
        items: [],
      })
    } else if (pathname.endsWith("/users/me")) {
      await reply({ email: "analyst@example.test", is_superuser: false })
    } else {
      await reply({
        page: 1,
        page_size: 100,
        total: 1,
        items: [
          {
            log_id: logId,
            file_name: "statistics.csv",
            timezone: "Europe/Moscow",
          },
        ],
      })
    }
  })
  return {
    queries,
    saved: () => board,
    setSaved: (initial: StatisticsBoard) => {
      board = initial
    },
    holdFilteredResponse: () => {
      let release = () => {}
      filteredResponse = new Promise<void>((resolve) => {
        release = resolve
      })
      return release
    },
    conflict: () => {
      forceConflict = true
    },
  }
}

async function addCard(page: Page, title: string) {
  await page
    .getByRole("button", { name: "Добавить карточку", exact: true })
    .click()
  await page
    .getByRole("dialog")
    .getByRole("button", { name: title, exact: true })
    .click()
}

test("saves chart positions and recalculates only changed data", async ({
  page,
}) => {
  const api = await setup(page)
  await page.goto(`/logs/${logId}`)
  await page.getByRole("button", { name: "Статистика", exact: true }).click()
  await expect(
    page.getByRole("heading", { name: "Холст пока пуст" }),
  ).toBeVisible()

  const mapGrid = page.locator(".pm-map").getByTestId("rf__background")
  const statisticsGrid = page
    .locator(".pm-stat-view")
    .getByTestId("rf__background")
  await expect(mapGrid.locator("pattern path")).toHaveCount(1)
  await expect(statisticsGrid).toBeVisible()
  await expect(statisticsGrid.locator("pattern path")).toHaveCount(1)
  expect(await statisticsGrid.locator("pattern").getAttribute("id")).not.toBe(
    await mapGrid.locator("pattern").getAttribute("id"),
  )

  await addCard(page, "Динамика запусков")
  await expect(
    page.getByRole("img", { name: /Столбчатая диаграмма/ }),
  ).toHaveCount(1)
  await expect.poll(() => api.saved().widgets?.length).toBe(1)
  expect(api.queries).toHaveLength(1)

  const first = api.saved().widgets?.[0]
  if (!first) throw new Error("Missing first card")
  const handle = page
    .getByRole("article", { name: "Динамика запусков" })
    .locator(".pm-stat-drag")
  const bounds = await handle.boundingBox()
  if (!bounds) throw new Error("Missing drag handle")
  await page.mouse.move(bounds.x + 30, bounds.y + 20)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 102, bounds.y + 72, { steps: 10 })
  await page.mouse.up()
  await expect
    .poll(() => api.saved().widgets?.[0].layout.x)
    .toBeGreaterThan(first.layout.x + 45)
  expect(api.queries).toHaveLength(1)

  await handle.click()
  const resize = page.locator(".pm-stat-resize-handle.bottom.right")
  const corner = await resize.boundingBox()
  if (!corner) throw new Error("Missing resize handle")
  await page.mouse.move(
    corner.x + corner.width / 2,
    corner.y + corner.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(corner.x + 36, corner.y + 28, { steps: 8 })
  await page.mouse.up()
  await expect
    .poll(() => api.saved().widgets?.[0].layout.width)
    .toBeGreaterThan(first.layout.width)
  expect(api.queries).toHaveLength(1)

  await page
    .getByRole("button", { name: "Настроить: Динамика запусков" })
    .click()
  await page.getByLabel("Вид графика").selectOption("line")
  await page.getByRole("button", { name: "Применить", exact: true }).click()
  await expect(
    page.getByRole("img", { name: /Линейная диаграмма/ }),
  ).toHaveCount(1)
  await expect.poll(() => api.saved().widgets?.[0].display).toBe("line")
  expect(api.queries).toHaveLength(1)

  await addCard(page, "Динамика запусков")
  await expect(
    page.getByRole("article", { name: "Динамика запусков" }),
  ).toHaveCount(2)
  await expect.poll(() => api.queries.length).toBe(2)
  expect(api.queries[1].widgets).toHaveLength(1)
  const second = page.getByRole("article", { name: "Динамика запусков" }).nth(1)
  await second
    .getByRole("button", { name: "Настроить: Динамика запусков" })
    .click()
  await page.getByLabel("Группировка").selectOption("day")
  await page.getByRole("button", { name: "Применить", exact: true }).click()
  await expect.poll(() => api.queries.length).toBe(3)
  expect(api.queries[2].widgets).toHaveLength(1)
  expect(api.queries[2].widgets[0].params).toEqual({ interval: "day" })
  await expect(second.getByText("По дням")).toBeVisible()
  await expect(page.getByText("Сохранено", { exact: true })).toBeVisible()

  const saved = api.saved()
  await page.reload()
  await expect(
    page.getByRole("button", { name: "Статистика", exact: true }),
  ).toHaveAttribute("aria-pressed", "true")
  await expect(
    page.getByRole("article", { name: "Динамика запусков" }),
  ).toHaveCount(2)
  await expect.poll(() => api.queries.length).toBe(4)
  expect(api.queries[3].widgets).toHaveLength(2)
  const reloadedNode = page.locator(`[data-id="${first.id}"]`)
  await expect(reloadedNode).toHaveCSS(
    "width",
    `${saved.widgets?.[0].layout.width}px`,
  )
  await expect(reloadedNode).toHaveCSS(
    "transform",
    `matrix(1, 0, 0, 1, ${saved.widgets?.[0].layout.x}, ${saved.widgets?.[0].layout.y})`,
  )
  const diagrams = page.getByRole("img", { name: /диаграмма. Точек/ })
  await expect(diagrams).toHaveCount(2)

  const release = api.holdFilteredResponse()
  await page.getByRole("button", { name: "Фильтры", exact: true }).click()
  await page.getByLabel("С", { exact: true }).fill("2026-12-11")
  await page.getByRole("button", { name: "Применить фильтры" }).click()
  try {
    await expect(page.getByText("Обновляем статистику…")).toBeVisible()
    await expect(diagrams).toHaveCount(2)
    await expect(page.getByText("Считаем данные…")).toHaveCount(0)
  } finally {
    release()
  }
  await expect(page.getByText("В этом срезе нет данных.")).toHaveCount(2)
  expect(api.queries).toHaveLength(5)
  expect(api.queries[4].widgets).toHaveLength(2)
  expect(api.queries[4].filters?.date_from).toBe("2026-12-11")
})

test("перестраивает отметки оси при изменении размера карточки", async ({
  page,
}) => {
  const api = await setup(page)
  api.setSaved({
    revision: 1,
    widgets: [
      {
        id: logId,
        type: "case_starts",
        params: { interval: "day" },
        display: "bar",
        layout: { x: 80, y: 80, width: 240, height: 220 },
      },
    ],
  })
  await page.goto(`/logs/${logId}?view=statistics`)
  const card = page.getByRole("article", { name: "Динамика запусков" })
  await expect(card.getByText("Период запуска")).toBeVisible()
  await expect(card.getByText("Число запущенных экземпляров")).toBeVisible()
  const ticks = card.locator(".pm-stat-category-tick")
  const bars = card.locator(".pm-stat-series-bars")
  await expect(bars).toHaveAttribute("d", /^(?:M[^M]*){28}$/)
  await expect.poll(() => ticks.count()).toBeGreaterThan(1)
  const narrowCount = await ticks.count()
  expect(narrowCount).toBeLessThan(28)

  await card.locator(".pm-stat-drag").click()
  const corner = await card
    .locator(".pm-stat-resize-handle.bottom.right")
    .boundingBox()
  if (!corner) throw new Error("Missing resize handle")
  await page.mouse.move(
    corner.x + corner.width / 2,
    corner.y + corner.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(corner.x + 340, corner.y + corner.height / 2, {
    steps: 10,
  })
  await page.mouse.up()

  await expect.poll(() => ticks.count()).toBeGreaterThan(narrowCount)
  await expect(bars).toHaveAttribute("d", /^(?:M[^M]*){28}$/)
  expect(
    await ticks.evaluateAll((labels) => {
      const bounds = labels.map((label) => label.getBoundingClientRect())
      return bounds.every(
        (rect, index) => index === 0 || bounds[index - 1].right <= rect.left,
      )
    }),
  ).toBe(true)
  expect(api.queries).toHaveLength(1)
})

test("keeps the draft on revision conflict and reloads the saved version on request", async ({
  page,
}) => {
  const api = await setup(page)
  await page.goto(`/logs/${logId}?view=statistics`)
  await expect(
    page.getByRole("heading", { name: "Холст пока пуст" }),
  ).toBeVisible()
  api.conflict()
  await addCard(page, "Показатель")
  await expect(
    page.getByRole("alert").getByText(/Холст изменился/),
  ).toBeVisible()
  await expect(
    page
      .getByRole("article", { name: "Число экземпляров" })
      .getByText("11", { exact: true }),
  ).toBeVisible()
  expect(api.saved().widgets).toEqual([])
  await page
    .getByRole("button", { name: "Заменить черновик сохранённой версией" })
    .click()
  await expect(
    page.getByRole("heading", { name: "Холст пока пуст" }),
  ).toBeVisible()
})

test("builds a chart by selecting the event field and a ten-second step", async ({
  page,
}) => {
  const api = await setup(page, true)
  await page.goto(`/logs/${logId}?view=statistics`)
  await addCard(page, "Линейная диаграмма")
  const form = page.getByRole("dialog")
  await form.getByLabel("Название карточки").fill("Оплаты по времени")
  await form.getByLabel("Уровень данных").selectOption("events")
  await form.getByLabel("Шаг времени").selectOption("10")
  await form.getByRole("button", { name: "Добавить условие" }).click()
  await form.getByLabel("Поле условия").selectOption("event.activity")
  await form.getByLabel("Значение", { exact: true }).fill("Paid")
  await form.getByRole("button", { name: "Построить", exact: true }).click()
  await expect(
    page.getByRole("img", { name: /Линейная диаграмма/ }),
  ).toBeVisible()
  const card = page.getByRole("article", { name: "Оплаты по времени" })
  await expect(card.getByText("Время события")).toBeVisible()
  await expect(card.getByText("Число событий")).toBeVisible()
  expect(api.queries[0].widgets[0]).toMatchObject({
    type: "explore",
    params: {
      source: "events",
      group: { kind: "time", field: "event.time", step: 10 },
      filters: [{ field: "event.activity", operator: "eq", value: "Paid" }],
    },
  })

  await page.getByRole("button", { name: "Данные: Оплаты по времени" }).click()
  await page.getByRole("button", { name: /11\.12\.2026 14:20:00/ }).click()
  await expect(
    page.getByRole("button", { name: "001", exact: true }),
  ).toBeVisible()
})

test("shares the header menus and fits the saved statistics board", async ({
  page,
}) => {
  const api = await setup(page)
  api.setSaved({
    revision: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    widgets: [
      {
        id: "c24340bc-fc10-4ceb-b7a5-559942cc8a42",
        type: "case_starts",
        display: "line",
        layout: { x: 24, y: 24, width: 448, height: 306 },
      },
      {
        id: "3ebdf0bf-68cc-4cd7-85ea-1b088de87e41",
        type: "case_starts",
        display: "bar",
        layout: { x: 1700, y: 500, width: 448, height: 306 },
      },
    ],
  })
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto(`/logs/${logId}`)
  const header = page.getByRole("banner")
  const scale = page.getByRole("group", { name: "Масштаб холста" })
  const filters = header.getByRole("button", { name: "Фильтры", exact: true })
  await expect(scale.getByRole("button", { name: "Вписать всё" })).toBeVisible()
  await filters.click()
  await expect(
    header.getByRole("dialog", { name: "Фильтры карты и экземпляров" }),
  ).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(filters).toBeFocused()

  await header.getByRole("button", { name: "Статистика", exact: true }).click()
  await expect(filters).toBeVisible()
  await filters.click()
  await expect(
    header.getByRole("dialog", { name: "Фильтры статистики" }),
  ).toBeVisible()
  const add = header.getByRole("button", {
    name: "Добавить карточку",
    exact: true,
  })
  await add.click()
  await expect(
    header.getByRole("dialog", { name: "Фильтры статистики" }),
  ).toBeHidden()
  await expect(
    header.getByRole("dialog", { name: "Каталог карточек" }),
  ).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(add).toBeFocused()

  await scale.getByRole("button", { name: "Вписать всё" }).click()
  await expect.poll(() => api.saved().viewport?.zoom).toBeLessThan(1)
  const saved = api.saved().viewport
  expect(saved?.x).not.toBe(0)
  await page.reload()
  await expect(scale).toContainText(`${Math.round((saved?.zoom ?? 1) * 100)}%`)
})

test("добавляет и восстанавливает три карточки обзора", async ({ page }) => {
  const api = await setup(page)
  await page.goto(`/logs/${logId}`)
  await page.getByRole("button", { name: "Статистика", exact: true }).click()
  await page.getByRole("button", { name: "Добавить обзор процесса" }).click()
  await expect
    .poll(() => api.saved().widgets?.map(({ type }) => type))
    .toEqual(["kpi", "kpi", "case_duration_histogram"])
  await page.reload()
  await expect(
    page.getByText("Распределение длительности", { exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Добавить обзор процесса" }),
  ).toHaveCount(0)
})
