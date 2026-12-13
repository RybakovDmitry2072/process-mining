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
    const review = page.getByRole("region", { name: "Переход для проверки" })
    await expect(review).toContainText("Проверка → Решение")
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

    const filters = page.getByRole("button", { name: "Фильтры", exact: true })
    await filters.click()
    const menu = page.getByRole("form", { name: "Общие фильтры" })
    await menu.getByLabel("Действие", { exact: true }).first().press("Escape")
    await expect(filters).toBeFocused()
    await expect(menu).toBeHidden()

    await filters.click()
    await menu
      .getByLabel("Действие", { exact: true })
      .first()
      .fill("Регистрация")
    await menu.getByRole("button", { name: "Применить фильтры" }).click()
    await expect(page.getByText("Обновляем карту…")).toBeVisible()
    await expect(last).toBeVisible()
    expect(await transform()).toBe(camera)

    releaseFilter()
    await expect(last).toHaveCount(0)
    await expect(
      page.getByText("Переход отсутствует в текущем срезе."),
    ).toBeVisible()
    expect(await transform()).toBe(camera)
  } finally {
    releaseFilter()
  }
})
