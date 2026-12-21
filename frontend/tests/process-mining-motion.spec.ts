import { expect, test } from "@playwright/test"

test.use({ storageState: { cookies: [], origins: [] } })

const logId = "250e2c70-2709-4cec-9f75-c16fd4629f29"
const graph = {
  nodes: [
    { id: "registration", label: "Регистрация", event_count: 7, case_count: 7 },
    { id: "check", label: "Проверка", event_count: 7, case_count: 7 },
    { id: "decision", label: "Решение", event_count: 4, case_count: 4 },
  ],
  edges: [
    {
      source: "registration",
      target: "check",
      occurrence_count: 7,
      case_count: 7,
      median_interval_seconds: 45,
    },
    {
      source: "check",
      target: "decision",
      occurrence_count: 4,
      case_count: 4,
      median_interval_seconds: 60,
    },
  ],
}
const summary = { event_count: 18, case_count: 7, variant_count: 1 }

test("the hero keeps its journals link visible in reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/")
  await expect(
    page.getByRole("link", { name: "Открыть журналы" }),
  ).toHaveAttribute("href", "/logs")
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS(
    "animation-name",
    "none",
  )
})

test("keeps the previous graph and camera while filtering and shows the latest transition", async ({
  page,
}) => {
  let analysisRequests = 0
  let releaseFilter: () => void = () => {}
  const filterGate = new Promise<void>((resolve) => {
    releaseFilter = resolve
  })
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.addInitScript(() =>
    localStorage.setItem("access_token", "motion-test"),
  )
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url())
    const headers = { "access-control-allow-origin": "*" }
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          ...headers,
          "access-control-allow-methods": "GET,POST,OPTIONS",
          "access-control-allow-headers": "authorization,content-type",
        },
      })
    } else if (pathname.endsWith("/activities")) {
      await route.fulfill({
        headers,
        json: graph.nodes.map(({ label }) => label),
      })
    } else if (pathname.endsWith("/analysis")) {
      analysisRequests += 1
      const filtered = !!route.request().postDataJSON().filters.activity
      if (filtered) await filterGate
      await route.fulfill({
        headers,
        json: {
          summary,
          graph: {
            nodes: graph.nodes,
            edges: filtered ? graph.edges.slice(0, 1) : graph.edges,
          },
        },
      })
    } else if (pathname.endsWith("/variants/search")) {
      await route.fulfill({
        headers,
        json: { summary, page: 1, page_size: 10, total: 0, items: [] },
      })
    } else if (pathname.endsWith("/users/me")) {
      await route.fulfill({
        headers,
        json: {
          email: "analyst@example.test",
          full_name: "Тестовый аналитик",
          is_superuser: false,
        },
      })
    } else {
      await route.fulfill({
        headers,
        json: {
          page: 1,
          page_size: 100,
          total: 1,
          items: [{ log_id: logId, file_name: "motion.csv", timezone: "UTC" }],
        },
      })
    }
  })

  try {
    await page.goto(`/logs/${logId}`)
    const first = page.getByRole("button", {
      name: "Переход Регистрация → Проверка",
    })
    const last = page.getByRole("button", {
      name: "Переход Проверка → Решение",
    })
    await expect(first).toBeVisible()
    await test.step("map detail applies only when the slider commits", async () => {
      const detail = page.getByText(/^Детализация ·/)
      await detail.click()
      const transitions = page.getByRole("slider", { name: "Переходы" })
      const activities = page.getByRole("slider", { name: "Действия" })
      const initialWidth = await transitions.evaluate(
        (slider) => slider.getBoundingClientRect().width,
      )
      await transitions.evaluate((element: HTMLInputElement) => {
        element.valueAsNumber = 0
        element.dispatchEvent(new Event("input", { bubbles: true }))
      })
      await expect(transitions).toHaveValue("0")
      await expect(first).toBeVisible()
      await transitions.dispatchEvent("change")
      await expect(first).toHaveCount(0)
      await transitions.press("End")
      await expect(transitions).toHaveValue("100")
      await expect(first).toBeVisible()
      expect(
        await transitions.evaluate(
          (slider) => slider.getBoundingClientRect().width,
        ),
      ).toBe(initialWidth)

      await activities.press("Home")
      await expect(activities).toHaveValue("0")
      await expect(first).toHaveCount(0)
      await activities.press("End")
      await expect(activities).toHaveValue("100")
      await expect(first).toBeVisible()
      await detail.click()
    })
    const review = page.getByRole("region", { name: "Переход для проверки" })
    await expect(review).toContainText("Проверка → Решение")
    await test.step("hide and restore the review for this journal", async () => {
      await review.getByRole("button", { name: "Скрыть подсказку" }).click()
      await expect(review).toHaveCount(0)
      await page.reload()
      await expect(first).toBeVisible()
      await expect(review).toHaveCount(0)
      await page.getByRole("button", { name: "Вид карты" }).click()
      await page.getByRole("button", { name: "Показать подсказку" }).click()
      await expect(review).toContainText("Проверка → Решение")
    })
    await test.step("switch and remember the map direction", async () => {
      const mapMenu = page.getByRole("button", { name: "Вид карты" })
      async function mapIsVertical() {
        const [start, end] = await page
          .locator(".react-flow__node")
          .evaluateAll((nodes) => {
            return ["Регистрация", "Решение"].map((name) => {
              const node = nodes.find(
                (element) =>
                  element.querySelector("strong")?.textContent === name,
              )
              if (!node) return null
              const { x, y } = node.getBoundingClientRect()
              return { x, y }
            })
          })
        if (!start || !end) return null
        return end.y - start.y > Math.abs(end.x - start.x)
      }

      await expect.poll(mapIsVertical).toBe(false)
      const before = analysisRequests
      await mapMenu.click()
      await page.getByRole("button", { name: "Вертикально" }).click()
      await expect.poll(mapIsVertical).toBe(true)
      expect(analysisRequests).toBe(before)

      await page.reload()
      await expect(first).toBeVisible()
      await expect.poll(mapIsVertical).toBe(true)
      await mapMenu.click()
      await page.getByRole("button", { name: "Горизонтально" }).click()
      await expect.poll(mapIsVertical).toBe(false)
    })
    await test.step("closing map panels preserves scenario visibility", async () => {
      const scenarios = page.getByRole("heading", {
        name: "Сценарии",
        exact: true,
      })
      const showScenarios = page.getByRole("button", {
        name: "Показать сценарии",
        exact: true,
      })
      const rulePanel = page.getByRole("region", {
        name: "Проверка соответствия",
      })
      const detailPanel = page.getByRole("region", {
        name: "Выбранный переход",
      })
      await expect(scenarios).toBeHidden()

      await page
        .getByRole("button", { name: "Проверка правила", exact: true })
        .click()
      await expect(rulePanel).toBeVisible()
      await rulePanel.getByRole("button", { name: "Закрыть" }).click()
      await expect(scenarios).toBeHidden()

      await first.press("Enter")
      await expect(detailPanel).toBeVisible()
      await detailPanel.getByRole("button", { name: "Закрыть" }).click()
      await expect(scenarios).toBeHidden()

      await showScenarios.click()
      await expect(scenarios).toBeVisible()
      await first.press("Enter")
      await detailPanel.getByRole("button", { name: "Закрыть" }).click()
      await expect(scenarios).toBeVisible()
      await page.getByRole("button", { name: "Свернуть сценарии" }).click()
    })
    const viewport = page.locator(".react-flow__viewport")
    const transform = () =>
      viewport.evaluate((element) => getComputedStyle(element).transform)
    await expect.poll(transform).not.toBe("matrix(1, 0, 0, 1, 0, 0)")
    const camera = await transform()

    await first.press("Enter")
    await last.press("Enter")
    await expect(
      page.getByRole("heading", { name: "Проверка → Решение" }),
    ).toBeVisible()
    await expect(page.locator(".pm-edge-pulse")).toHaveCSS("display", "none")
    expect(await transform()).toBe(camera)

    await test.step("switching transitions cancels only the previous click animation", async () => {
      await page.emulateMedia({ reducedMotion: "no-preference" })
      const firstFlow = first.locator(".pm-edge-flow:not(.pm-edge-pulse)")
      await firstFlow.evaluate((path) =>
        path.setAttribute("data-test-flow", "original"),
      )

      await first.dispatchEvent("click")
      await expect(first.locator(".pm-edge-pulse")).toHaveCSS(
        "animation-name",
        "pm-edge-travel",
      )
      await last.dispatchEvent("click")

      await expect(first.locator(".pm-edge-pulse")).toHaveCount(0)
      await expect(firstFlow).toHaveAttribute("data-test-flow", "original")
      await expect(last.locator(".pm-edge-pulse")).toHaveCSS(
        "animation-name",
        "pm-edge-travel",
      )
      await page.emulateMedia({ reducedMotion: "reduce" })
    })

    await test.step("switching nodes only animates edges of the newly pinned node", async () => {
      await page.emulateMedia({ reducedMotion: "no-preference" })
      const registration = page.getByRole("button", { name: /^Регистрация/ })
      const decision = page.getByRole("button", { name: /^Решение/ })
      const firstFlow = first.locator(
        ".pm-edge-flow:not(.pm-edge-pulse, .pm-edge-node-pulse)",
      )
      await firstFlow.evaluate((path) =>
        path.setAttribute("data-test-flow", "original"),
      )

      await registration.dispatchEvent("click")
      await expect(firstFlow).toHaveAttribute("data-test-flow", "original")
      await expect(first.locator(".pm-edge-node-pulse")).toHaveCSS(
        "animation-name",
        "pm-edge-travel",
      )
      await expect(last.locator(".pm-edge-node-pulse")).toHaveCount(0)

      await decision.dispatchEvent("click")
      await expect(first.locator(".pm-edge-node-pulse")).toHaveCount(0)
      await expect(firstFlow).toHaveAttribute("data-test-flow", "original")
      await expect(last.locator(".pm-edge-node-pulse")).toHaveCSS(
        "animation-name",
        "pm-edge-travel",
      )

      await decision.dispatchEvent("click")
      await expect(page.locator(".pm-edge-node-pulse")).toHaveCount(0)
      await page.emulateMedia({ reducedMotion: "reduce" })
    })

    const filters = page.getByRole("button", { name: "Фильтры", exact: true })
    await filters.click()
    const filterDialog = page.getByRole("banner").getByRole("dialog", {
      name: "Фильтры карты и экземпляров",
    })
    await expect(filterDialog).toBeVisible()
    const menu = filterDialog.getByRole("form", { name: "Общие фильтры" })
    await expect(
      menu.getByRole("button", { name: "Повтор действия" }),
    ).toBeVisible()
    expect(await transform()).toBe(camera)
    await menu.getByLabel("Действие", { exact: true }).first().press("Escape")
    await expect(filters).toBeFocused()
    await expect(menu).toBeHidden()

    await filters.click()
    await menu
      .getByLabel("Действие", { exact: true })
      .first()
      .fill("Регистрация")
    // The open combobox hides the rest of the form from the accessibility tree.
    await page.getByRole("option", { name: "Регистрация", exact: true }).click()
    await menu.getByRole("button", { name: "Применить фильтры" }).click()
    await expect(page.getByText("Обновляем карту…")).toBeVisible()
    await expect(last).toBeVisible()
    expect(await transform()).toBe(camera)

    const check = page.locator(".pm-map-card").filter({ hasText: "Проверка" })
    await expect(check).toHaveAttribute("data-role", "main")
    releaseFilter()
    await expect(last).toHaveCount(0)
    await expect(check).toHaveAttribute("data-role", "main")
    await expect(
      page.getByText("Переход отсутствует в текущем срезе."),
    ).toBeVisible()
    expect(await transform()).toBe(camera)
  } finally {
    releaseFilter()
  }
})

test("map preserves scenario numbers and supports independent highlighting", async ({
  page,
}) => {
  const variants = [
    {
      variant_id: "first",
      activities: ["Регистрация", "Проверка"],
      case_count: 3,
      case_share: 3 / 7,
      median_observed_duration_seconds: 45,
    },
    {
      variant_id: "second",
      activities: ["Регистрация", "Проверка", "Решение"],
      case_count: 4,
      case_share: 4 / 7,
      median_observed_duration_seconds: 105,
    },
  ]
  await page.addInitScript(() =>
    localStorage.setItem("access_token", "legend-test"),
  )
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url())
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "authorization,content-type",
    }
    const reply = (json: unknown) => route.fulfill({ json, headers })
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers })
    }
    if (pathname.endsWith("/analysis")) {
      const selectedIds: string[] | undefined = route.request().postDataJSON()
        .filters.variant_ids
      const members = (ids: string[]) =>
        selectedIds
          ? { variant_ids: ids.filter((id) => selectedIds.includes(id)) }
          : {}
      return reply({
        summary,
        variants,
        graph: {
          nodes: graph.nodes.map((node) => ({
            ...node,
            ...members(
              node.id === "decision" ? ["second"] : ["first", "second"],
            ),
          })),
          edges: graph.edges.map((edge) => ({
            ...edge,
            ...members(
              edge.target === "decision" ? ["second"] : ["first", "second"],
            ),
          })),
        },
      })
    }
    if (pathname.endsWith("/variants/search")) {
      return reply({
        summary,
        page: 1,
        page_size: 10,
        total: variants.length,
        items: variants,
      })
    }
    if (pathname.endsWith("/users/me")) {
      return reply({ email: "analyst@example.test", is_superuser: false })
    }
    return reply({
      page: 1,
      page_size: 100,
      total: 1,
      items: [{ log_id: logId, file_name: "legend.csv", timezone: "UTC" }],
    })
  })

  await page.goto(`/logs/${logId}`)
  await page
    .getByRole("button", { name: "Показать сценарии", exact: true })
    .click()
  await page.getByRole("checkbox", { name: "Выбрать Сценарий №1" }).check()
  await page.getByRole("checkbox", { name: "Выбрать Сценарий №2" }).check()
  await page
    .getByRole("button", { name: "Показать выбранные сценарии" })
    .click()

  const sharedEdge = page.getByRole("button", {
    name: "Переход Регистрация → Проверка",
  })
  const scenarioNumbers = /№1 · №2/
  await expect(sharedEdge).toContainText(scenarioNumbers)
  await page.getByRole("button", { name: "Вид карты" }).click()
  await page.getByRole("button", { name: "Вертикально" }).click()
  await expect(
    page.locator(".pm-activity .react-flow__handle-top"),
  ).toHaveCount(graph.nodes.length)
  await expect(sharedEdge).toContainText(scenarioNumbers)
  await page.reload()
  await expect(sharedEdge).toContainText(scenarioNumbers)

  const focus = page.getByRole("combobox", { name: "Подсветка" })
  const exclusiveEdge = page
    .getByRole("button", { name: "Переход Проверка → Решение" })
    .locator(".react-flow__edge-path")
  const commonEdge = page
    .getByRole("button", { name: "Переход Регистрация → Проверка" })
    .locator(".react-flow__edge-path")
  await expect(
    page.locator(".react-flow").getByRole("combobox", { name: "Подсветка" }),
  ).toHaveCount(0)
  await focus.selectOption({ label: "Сценарий №1" })
  await expect(exclusiveEdge).toHaveCSS("opacity", "0.3")
  await focus.selectOption({ label: "Без подсветки" })
  await expect(exclusiveEdge).toHaveCSS("opacity", "1")
  await focus.selectOption({ label: "Общие переходы" })
  await expect(commonEdge).toHaveCSS("opacity", "1")
  await expect(exclusiveEdge).toHaveCSS("opacity", "0.3")
})
