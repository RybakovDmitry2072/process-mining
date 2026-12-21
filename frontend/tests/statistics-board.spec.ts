import { expect, type Locator, type Page, test } from "@playwright/test"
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

async function setup(page: Page, withExplorer = false, fullCatalog = false) {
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
              ...(fullCatalog && {
                widgets: [
                  ...catalog.widgets.filter((option) => option.type !== "kpi"),
                  {
                    type: "kpi",
                    displays: ["number"],
                    params: {
                      metric: {
                        values: [
                          "case_count",
                          "event_count",
                          "variant_count",
                          "median_duration",
                        ],
                      },
                    },
                  },
                  { type: "activity_frequency", displays: ["horizontal_bar"] },
                  { type: "top_variants", displays: ["horizontal_bar"] },
                ],
              }),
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
                    id: "case.duration",
                    label: "Длительность экземпляра",
                    kind: "number",
                    operators: ["gte", "lte"],
                    sources: ["cases", "events", "transitions"],
                    duration: true,
                  },
                  {
                    id: "segment.start",
                    label: "Начало участка",
                    kind: "datetime",
                    operators: ["gte"],
                    sources: ["segments"],
                  },
                  {
                    id: "segment.duration",
                    label: "Длительность участка",
                    kind: "number",
                    operators: ["gte", "lte"],
                    sources: ["segments"],
                    duration: true,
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
                    operators: ["eq", "in"],
                    sources: ["events"],
                  },
                  {
                    id: "case.route",
                    label: "Маршрут",
                    kind: "text",
                    operators: ["eq", "in"],
                    sources: ["cases", "events", "transitions"],
                  },
                  {
                    id: "case.attr.Отдел",
                    label: "Отдел · Экземпляр",
                    kind: "boolean",
                    operators: ["eq"],
                    sources: ["cases", "events", "transitions"],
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
                ? widget.params.group?.kind === "bins"
                  ? {
                      unit: "count",
                      rows: [
                        {
                          key: "bin_0",
                          label: "0 – 900",
                          lower_bound: 0,
                          upper_bound: 900,
                          value: 2,
                          observation_count: 2,
                          case_count: 2,
                        },
                      ],
                    }
                  : {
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
    } else if (pathname.endsWith("/precedence")) {
      await reply({ evaluated_case_count: 7, violated_case_count: 2 })
    } else if (pathname.endsWith("/activities")) {
      await reply(["Шаг 10", "Оплачен", "Шаг 2", "Проверен", "Создан"])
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
      const { page: variantPage = 1, page_size: size = 10 } = route
        .request()
        .postDataJSON()
      const hasRoutes = size === 1 || size === 100
      await reply({
        summary: { case_count: 7, variant_count: hasRoutes ? 1 : 0 },
        page: variantPage,
        page_size: size,
        total: hasRoutes ? 1 : 0,
        items: hasRoutes
          ? [
              {
                variant_id: "main",
                activities: ["Создан", "Проверен", "Проверен", "Оплачен"],
                case_count: 7,
                case_share: 1,
              },
            ]
          : [],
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

async function choose(scope: Page | Locator, label: string, option: string) {
  await scope.getByRole("combobox", { name: label, exact: true }).click()
  await scope.getByRole("option", { name: option, exact: true }).click()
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
  await expect(mapGrid.locator("pattern circle")).toHaveCount(1)
  await expect(statisticsGrid).toBeVisible()
  await expect(statisticsGrid.locator("pattern circle")).toHaveCount(1)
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
  await choose(page, "Вид графика", "Линия")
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
  await choose(page, "Группировка", "По дням")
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

test("keeps a custom time interval and period when switching chart types", async ({
  page,
}) => {
  const api = await setup(page, true)
  await page.goto(`/logs/${logId}?view=statistics`)
  await addCard(page, "Линейная диаграмма")
  const form = page.getByRole("dialog")
  await form.getByLabel("Название карточки").fill("Оплаты по времени")
  await choose(form, "Уровень данных", "События")
  await choose(form, "Период по", "Время события")
  await choose(form, "Единица интервала", "Секунды")
  await form.getByLabel("Ширина интервала").fill("7")
  await choose(form, "Вид графика", "Вертикальные столбцы")
  await expect(form.getByLabel("Ширина интервала")).toHaveValue("7")
  await expect(
    form.getByRole("combobox", { name: "Единица интервала" }),
  ).toHaveText("Секунды")
  await expect(form.getByRole("combobox", { name: "Период по" })).toHaveText(
    "Время события",
  )
  await choose(form, "Вид графика", "Линейная диаграмма")
  await form.getByRole("button", { name: "Добавить условие" }).click()
  await choose(form, "Поле условия", "Операция события")
  await choose(form, "Оператор", "Одно из")
  const operation = form.getByRole("combobox", { name: "Добавить значение" })
  await operation.fill("пров")
  await form.getByRole("option", { name: "Проверен", exact: true }).click()
  await operation.fill("опла")
  await form.getByRole("option", { name: "Оплачен", exact: true }).click()
  await form.getByRole("button", { name: "Убрать «Проверен»" }).click()
  await form.getByRole("button", { name: "Добавить условие" }).click()
  const routeCondition = form.locator(".pm-explore-condition").last()
  await choose(routeCondition, "Поле условия", "Маршрут")
  await routeCondition.getByRole("combobox", { name: "Значение" }).fill("созд")
  await routeCondition
    .getByRole("option", {
      name: "Создан → Проверен → Проверен → Оплачен",
    })
    .click()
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
      period_field: "event.time",
      group: {
        kind: "time",
        field: "event.time",
        interval: { amount: 7, unit: "second" },
      },
      filters: [
        { field: "event.activity", operator: "in", value: ["Оплачен"] },
        {
          field: "case.route",
          operator: "eq",
          value: "Создан → Проверен → Проверен → Оплачен",
        },
      ],
    },
  })

  await page.getByRole("button", { name: "Данные: Оплаты по времени" }).click()
  await page.getByRole("button", { name: /11\.12\.2026 14:20:00/ }).click()
  await expect(
    page.getByRole("button", { name: "001", exact: true }),
  ).toBeVisible()
})

test("saves histogram display units independently of its bin width", async ({
  page,
}) => {
  const api = await setup(page, true)
  await page.goto(`/logs/${logId}?view=statistics`)
  await addCard(page, "Гистограмма")
  const form = page.getByRole("dialog")
  await choose(form, "Разбиение гистограммы", "По ширине интервала")
  await form.getByLabel("Ширина интервала").fill("15")
  await form.getByText("Отображение", { exact: true }).click()
  await choose(form, "Единица длительности", "Минуты")
  await form.getByLabel("С", { exact: true }).fill("2026-12-11T14:20")
  await form.getByRole("button", { name: "Построить", exact: true }).click()
  const card = page.getByRole("article", { name: "Гистограмма" })
  await expect(
    card.getByText("Длительность экземпляра, мин", { exact: true }),
  ).toBeVisible()
  expect(api.queries[0].widgets[0]).toMatchObject({
    params: {
      operation: "count",
      group: { kind: "bins", interval: { amount: 15, unit: "minute" } },
    },
  })
  await expect
    .poll(() => api.saved().widgets?.[0])
    .toMatchObject({
      duration_unit: "minute",
      params: { group: { interval: { amount: 15, unit: "minute" } } },
    })
  await page.reload()
  await page.getByRole("button", { name: "Настроить: Гистограмма" }).click()
  await form.getByText("Отображение", { exact: true }).click()
  await expect(
    form.getByRole("combobox", { name: "Единица длительности" }),
  ).toHaveText("Минуты")
  await expect(form.getByLabel("Ширина интервала")).toHaveValue("15")
  await expect(form.getByLabel("С", { exact: true })).toHaveValue(
    "2026-12-11T14:20",
  )
})

test("builds a route segment histogram from the selected operations", async ({
  page,
}) => {
  const api = await setup(page, true)
  await page.goto(`/logs/${logId}?view=statistics`)
  await addCard(page, "Участок маршрута")
  const form = page.getByRole("dialog")
  const from = form.getByRole("combobox", { name: "От операции" })
  const to = form.getByRole("combobox", { name: "До операции" })
  await from.click()
  await expect(form.getByRole("option")).toHaveText([
    "Создан",
    "Проверен",
    "Оплачен",
    "Шаг 2",
    "Шаг 10",
  ])
  await from.fill("СОЗД")
  await expect(form.getByRole("option")).toHaveText(["Создан"])
  await from.press("ArrowDown")
  await from.press("Enter")
  await expect(from).toHaveValue("Создан")

  await to.click()
  await to.fill("нет такой операции")
  await expect(form.getByText("Ничего не найдено")).toBeVisible()
  await to.press("Escape")
  await expect(form).toBeVisible()
  await expect(form.getByRole("listbox")).toHaveCount(0)
  await to.fill("опла")
  await form.getByRole("option", { name: "Оплачен" }).click()
  await expect(to).toHaveValue("Оплачен")
  await form.getByRole("button", { name: "Построить", exact: true }).click()
  const card = page.getByRole("article", { name: "Участок маршрута" })
  await expect(card.getByText("Создан → Оплачен")).toBeVisible()
  await expect
    .poll(() => api.queries[0]?.widgets[0])
    .toMatchObject({
      params: {
        source: "segments",
        route_segment: { from_activity: "Создан", to_activity: "Оплачен" },
        group: { kind: "bins", field: "segment.duration" },
      },
    })
  await expect
    .poll(() => api.saved().widgets?.[0])
    .toMatchObject({
      params: {
        route_segment: { from_activity: "Создан", to_activity: "Оплачен" },
      },
    })
  await page.reload()
  await page
    .getByRole("button", { name: "Настроить: Участок маршрута" })
    .click()
  await expect(from).toHaveValue("Создан")
  await expect(to).toHaveValue("Оплачен")
})

test("uses the shared operation choices in rules and statistics filters", async ({
  page,
}) => {
  const api = await setup(page, true)
  await page.goto(`/logs/${logId}`)
  await page.getByRole("button", { name: "Проверка правила" }).click()
  const check = page.getByRole("region", { name: "Проверка соответствия" })
  const required = check.getByRole("combobox", {
    name: "Обязательное действие",
  })
  const dependent = check.getByRole("combobox", { name: "Зависимое действие" })
  await required.fill("созд")
  await check.getByRole("option", { name: "Создан" }).click()
  await expect(required).toHaveValue("Создан")
  await dependent.click()
  await dependent.fill("опла")
  await check.getByRole("option", { name: "Оплачен" }).click()
  await expect(dependent).toHaveValue("Оплачен")
  const request = page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith("/precedence"),
  )
  await check.getByRole("button", { name: "Проверить", exact: true }).click()
  expect((await request).postDataJSON().rule).toEqual({
    required_activity: "Создан",
    dependent_activity: "Оплачен",
  })

  await page.getByRole("button", { name: "Статистика", exact: true }).click()
  await page.getByRole("button", { name: "Фильтры", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Фильтры статистики" })
  const repeat = dialog.getByRole("group", { name: "Повторение действия" })
  const operation = dialog
    .getByRole("combobox", { name: "Действие", exact: true })
    .first()
  await operation.fill("пров")
  await dialog.getByRole("option", { name: "Проверен" }).click()
  await dialog.getByRole("button", { name: "Очистить поле «Действие»" }).click()
  await expect(operation).toHaveValue("")
  const repeatedAction = repeat.getByRole("combobox", { name: "Действие" })
  await repeatedAction.click()
  await repeatedAction.fill("опла")
  await repeat.getByRole("option", { name: "Оплачен" }).click()
  await expect(repeatedAction).toHaveValue("Оплачен")
  const minimum = repeat.getByLabel("Минимум появлений")
  await minimum.click()
  await minimum.fill("3")
  await expect(minimum).toHaveValue("3")
  const attribute = dialog.getByRole("group", { name: "Атрибут экземпляра" })
  const attributeName = attribute.getByRole("combobox", { name: "Название" })
  await attributeName.click()
  await attributeName.fill("отдел")
  await attribute.getByRole("option", { name: "Отдел", exact: true }).click()
  await choose(attribute, "Значение", "Нет")
  await dialog.getByRole("button", { name: "Применить фильтры" }).click()
  await expect
    .poll(() => api.saved().filters)
    .toMatchObject({
      activity_repetition: { activity: "Оплачен", min_count: 3 },
      case_attribute: { name: "Отдел", value: false },
    })
  expect(api.saved().filters?.activity).toBeUndefined()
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
    page.getByRole("heading", {
      name: "Распределение длительности",
      exact: true,
    }),
  ).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Добавить обзор процесса" }),
  ).toHaveCount(0)
})

test("Обзор сохраняет восемь карточек и раскладку при смене экрана", async ({
  page,
}) => {
  const api = await setup(page, true, true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto(`/logs/${logId}?view=statistics`)
  await page.getByRole("button", { name: "Добавить обзор процесса" }).click()
  await expect(page.locator(".pm-stat-card")).toHaveCount(8)
  await expect(page.locator(".pm-stat-kpi")).toHaveCount(4)
  await expect(page.locator(".pm-stat-ranking")).toHaveCount(2)
  const plot = page.locator(".pm-stat-plot").first()
  await plot.focus()
  await plot.press("ArrowRight")
  await expect(page.locator(".pm-stat-tooltip")).toBeVisible()
  await plot.press("Escape")
  await expect(page.locator(".pm-stat-tooltip")).toHaveCount(0)
  await expect.poll(() => api.saved().widgets?.length).toBe(8)
  const board = api.saved()
  const layouts = board.widgets!.map((w) => w.layout)
  for (const [index, a] of layouts.entries()) {
    for (const b of layouts.slice(index + 1)) {
      expect(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
      ).toBe(true)
    }
  }
  await page.setViewportSize({ width: 320, height: 740 })
  await expect(page.locator(".pm-stat-list .pm-stat-card")).toHaveCount(8)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  )
  for (const name of ["Холст", "Список", "Холст"]) {
    await page.getByRole("button", { name, exact: true }).click()
  }
  await expect(page.locator(".pm-stat-view .react-flow__node")).toHaveCount(8)
  await expect(
    page.getByRole("button", { name: "Вписать всё" }),
  ).toBeInViewport()
  expect(api.saved()).toEqual(board)
  await page.reload()
  await expect(page.locator(".pm-stat-list .pm-stat-card")).toHaveCount(8)
  expect(api.saved()).toEqual(board)
})

test("предпросмотр учитывает фильтры и не меняет сохранённую доску", async ({
  page,
}) => {
  const api = await setup(page, true)
  api.setSaved({ revision: 2, filters: { activity: "Создан" }, widgets: [] })
  await page.goto(`/logs/${logId}?view=statistics`)
  await addCard(page, "Линейная диаграмма")
  const form = page.getByRole("dialog")
  await form.getByRole("button", { name: "Предпросмотр" }).click()
  await expect(form.locator(".pm-stat-preview .pm-stat-plot")).toBeVisible()
  expect(api.queries[0].filters?.activity).toBe("Создан")
  expect(api.saved().revision).toBe(2)
  await form.getByLabel("Ширина интервала").fill("3")
  await expect(form.locator(".pm-stat-preview")).toHaveCount(0)
  await form.getByRole("button", { name: "Построить" }).click()
  await expect.poll(() => api.saved().widgets?.length).toBe(1)
  await page
    .getByRole("button", { name: "Настроить: Линейная диаграмма" })
    .click()
  await form.getByRole("button", { name: "Дублировать" }).click()
  await expect.poll(() => api.saved().widgets?.length).toBe(2)
  await page
    .getByRole("button", { name: "Настроить: Линейная диаграмма" })
    .last()
    .click()
  await form.getByRole("button", { name: "Удалить карточку" }).click()
  await expect.poll(() => api.saved().widgets?.length).toBe(1)
  await page.reload()
  await expect(page.getByRole("article")).toHaveCount(1)
})

test("выравнивание можно отменить без повторного расчёта", async ({ page }) => {
  const api = await setup(page)
  const initial = {
    revision: 3,
    viewport: { x: 25, y: 30, zoom: 0.8 },
    widgets: [logId, "3ebdf0bf-68cc-4cd7-85ea-1b088de87e41"].map((id) => ({
      id,
      type: "case_starts" as const,
      display: "line" as const,
      layout: { x: 100, y: 100, width: 400, height: 300 },
    })),
  }
  api.setSaved(initial)
  await page.goto(`/logs/${logId}?view=statistics`)
  await expect(page.locator(".pm-stat-plot")).toHaveCount(2)
  await page.getByRole("button", { name: "Выровнять", exact: true }).click()
  await expect.poll(() => api.saved().revision).toBe(4)
  const [a, b] = api.saved().widgets!
  expect(a.layout.x + a.layout.width).toBeLessThan(b.layout.x)
  await page.getByRole("button", { name: "Отменить выравнивание" }).click()
  await expect.poll(() => api.saved().widgets).toEqual(initial.widgets)
  expect(api.saved().viewport).toEqual(initial.viewport)
  expect(api.queries).toHaveLength(1)
})
