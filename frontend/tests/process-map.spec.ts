import { expect, type Page, test } from "@playwright/test"
import { operationRoles } from "../src/components/ProcessMining/operationRoles"

test.use({ storageState: { cookies: [], origins: [] } })
const logId = "250e2c70-2709-4cec-9f75-c16fd4629f29"
const names = [
  "Принятие заявки",
  "Проверка реквизитов и договорных обязательств по заявке",
  "Доработка",
  "Согласование",
  "Выплата",
  "Закрытие",
]

test("Роли зависят от структуры графа, включая замкнутые компоненты", () => {
  const edges = [
    ["a", "b"],
    ["b", "c"],
    ["b", "d"],
    ["c", "e"],
    ["d", "e"],
    ["e", "f"],
    ["d", "d"],
    ["x", "y"],
    ["y", "z"],
    ["z", "x"],
  ].map(([source, target]) => ({
    source,
    target,
    occurrence_count: 1,
    case_count: 1,
    median_interval_seconds: 1,
  }))
  for (const prefix of ["Отмена", "Создание", "操作"]) {
    const nodes = [..."abcdefxyz"].map((id) => ({
      id,
      label: prefix + id,
      event_count: 1,
      case_count: 1,
    }))
    expect(Object.fromEntries(operationRoles({ nodes, edges }))).toEqual({
      a: "start",
      b: "split",
      c: "main",
      d: "loop",
      e: "merge",
      f: "end",
      x: "main",
      y: "main",
      z: "return",
    })
  }
})

async function openMap(page: Page, large = false) {
  const labels = large
    ? Array.from({ length: 32 }, (_, i) => `Операция ${i + 1}`)
    : names
  const pairs = large
    ? [
        ...labels.slice(1).map((_, i) => [i, i + 1]),
        ...Array.from({ length: 15 }, (_, i) => [i * 2 + 1, i * 2 - 1]).slice(
          1,
        ),
        ...Array.from({ length: 8 }, (_, i) => [i * 3, i * 3 + 4]),
        [4, 4],
        [12, 12],
      ]
    : [
        [0, 1],
        [1, 3],
        [1, 1],
        [1, 2],
        [2, 1],
        [2, 3],
        [3, 4],
        [3, 5],
        [4, 5],
      ]
  const graph = {
    nodes: labels.map((label, i) => ({
      label,
      id: String(i),
      event_count: 4000 - i,
      case_count: 900,
    })),
    edges: pairs.map(([from, to], i) => ({
      source: String(from),
      target: String(to),
      occurrence_count: 3847 - i,
      case_count: 900,
      median_interval_seconds: 45240 + i,
    })),
  }
  const summary = { case_count: 900, event_count: 12600, variant_count: 1 }
  const variants = [
    {
      variant_id: "main",
      activities: large
        ? labels
        : [names[0], names[1], names[3], names[4], names[5]],
      case_count: 900,
      case_share: 1,
      median_observed_duration_seconds: 3600,
    },
  ]
  await page.addInitScript((id) => {
    localStorage.setItem("access_token", "map-test")
    localStorage.setItem(
      `pm-transition-sla:${id}`,
      JSON.stringify([
        {
          from_activity: "Принятие заявки",
          to_activity:
            "Проверка реквизитов и договорных обязательств по заявке",
          threshold_seconds: 60,
        },
      ]),
    )
  }, logId)
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url()).pathname
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "authorization,content-type",
    }
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers })
    const reply = (json: unknown) => route.fulfill({ json, headers })
    if (url.endsWith("/analysis")) return reply({ graph, summary, variants })
    if (url.endsWith("/users/me"))
      return reply({ email: "analyst@example.test", is_superuser: false })
    if (url.endsWith("/variants/search"))
      return reply({
        summary,
        page: 1,
        page_size: 10,
        total: 1,
        items: variants,
      })
    if (url.includes("sla"))
      return reply([
        { from_activity: names[0], to_activity: names[1], breach_count: 121 },
      ])
    return reply({
      page: 1,
      page_size: 100,
      total: 1,
      items: [{ log_id: logId, file_name: "routes.csv", timezone: "UTC" }],
    })
  })
  await page.goto(`/logs/${logId}`)
  await expect(page.locator(".pm-activity").first()).toBeVisible()
}

async function checkGeometry(page: Page) {
  await page.locator(".pm-map").evaluate(async (el) => {
    await Promise.allSettled(
      el.getAnimations({ subtree: true }).map((a) => a.finished),
    )
  })
  const errors = await page
    .locator(".react-flow__viewport")
    .evaluate((canvas) => {
      const failures = new Set<string>()
      const nodes = [...canvas.querySelectorAll(".pm-map-card")]
      const labels = [...canvas.querySelectorAll(".react-flow__edge-textbg")]
      const boxes = [...nodes, ...labels].map((item) => ({
        box: item.getBoundingClientRect(),
        edge: item.closest(".react-flow__edge"),
        name:
          item.closest(".react-flow__edge")?.getAttribute("aria-label") ??
          item.textContent,
      }))
      for (const [i, { box: a, name }] of boxes.entries()) {
        for (const { box: b, name: other } of boxes.slice(i + 1)) {
          if (
            a.left < b.right &&
            a.right > b.left &&
            a.top < b.bottom &&
            a.bottom > b.top
          )
            failures.add(`${name} overlaps ${other}`)
        }
      }
      for (const path of canvas.querySelectorAll<SVGPathElement>(
        ".react-flow__edge-path",
      )) {
        const matrix = path.getScreenCTM()!
        const edge = path.closest(".react-flow__edge")
        const length = path.getTotalLength()
        for (let d = 3; d < length - 2; d += 6) {
          const { x, y } = path.getPointAtLength(d).matrixTransform(matrix)
          for (const box of boxes) {
            if (box.edge === edge) continue
            const { left, right, top, bottom } = box.box
            if (x > left && x < right && y > top && y < bottom)
              failures.add(
                `${edge?.getAttribute("aria-label")} crosses ${box.name}`,
              )
          }
        }
      }
      return [...failures]
    })
  expect(errors).toEqual([])
}

for (const width of [390, 1440]) {
  test(`Карта с циклами, SLA и быстрыми переключениями · ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await openMap(page)
    await expect(page.locator(".pm-process-edge")).toHaveCount(9)
    await expect(
      page.locator('.pm-process-edge[data-feedback="true"]').first(),
    ).toBeVisible()
    for (const [from, to] of [
      [1, 2],
      [2, 1],
    ]) {
      await expect(
        page
          .getByRole("button", {
            name: `Переход ${names[from]} → ${names[to]}`,
          })
          .locator(".pm-process-edge"),
      ).toHaveAttribute("data-feedback", "true")
    }
    await expect(page.getByText("SLA: 121")).toBeVisible()
    await expect(page.locator('[data-role="loop"] .pm-sla-alert')).toBeVisible()
    const roles = () =>
      page
        .locator(".pm-activity .pm-map-card")
        .evaluateAll((cards) =>
          cards.map((card) => card.getAttribute("data-role")),
        )
    const expectedRoles = ["start", "loop", "return", "split", "main", "end"]
    expect(await roles()).toEqual(expectedRoles)
    await checkGeometry(page)
    const time = page.getByRole("button", { name: "Время между событиями" })
    const frequency = page.getByRole("button", { name: "Частота" })
    const focus = page.getByRole("button", { name: "Самый частый маршрут" })
    const values = await page.locator(".pm-transition-value").elementHandles()
    for (const button of [time, frequency, time, focus, focus, focus])
      await button.dispatchEvent("click")
    await expect(
      page.locator('.pm-process-edge[data-highlighted="true"]'),
    ).toHaveCount(4)
    await expect(page.locator(".react-flow__edge-text").first()).toHaveText(
      "12 ч 34 мин",
    )
    for (const value of values)
      expect(await value.evaluate((el) => el.isConnected)).toBe(true)
    await page.getByRole("button", { name: "Вид карты" }).click()
    await page
      .getByRole("button", {
        name: width === 390 ? "Горизонтально" : "Вертикально",
      })
      .click()
    await expect(
      page.locator(
        width === 390
          ? ".pm-activity .react-flow__handle-left"
          : ".pm-activity .react-flow__handle-top",
      ),
    ).toHaveCount(6)
    expect(await roles()).toEqual(expectedRoles)
    await checkGeometry(page)
    await page.getByRole("button", { name: "Вписать всё" }).click()
    await expect(page.locator(".pm-map-card").last()).toBeInViewport()
    const operation = page.locator(".pm-map-card").nth(1)
    await operation.click()
    await expect(operation).toHaveAttribute("aria-pressed", "true")
    await operation.press("Escape")
    await expect(operation).toHaveAttribute("aria-pressed", "false")
    await operation.press("Enter")
    await expect(page.locator(".pm-pinned-operation")).toContainText(names[1])
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width)
  })
}

test("Большая карта сохраняет мини-карту, масштаб и перетаскивание", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await openMap(page, true)
  await expect(page.getByTestId("rf__minimap")).toBeVisible()
  await page.locator(".pm-map-detail-level summary").click()
  for (const name of ["Действия", "Переходы"])
    await page.getByRole("slider", { name }).press("End")
  await expect(page.locator(".pm-activity")).toHaveCount(32)
  await expect(page.locator(".pm-process-edge")).toHaveCount(55)
  await checkGeometry(page)
  const camera = () =>
    page
      .locator(".react-flow__viewport")
      .evaluate((el) => getComputedStyle(el).transform)
  await page.getByRole("button", { name: "Вписать всё" }).click()
  const fit = await camera()
  await page.getByRole("button", { name: "Увеличить масштаб" }).click()
  await expect.poll(camera).not.toBe(fit)
  const zoom = await camera()
  const pane = await page.locator(".react-flow__pane").boundingBox()
  await page.mouse.move(pane!.x + 40, pane!.y + 26)
  await page.mouse.down()
  await page.mouse.move(pane!.x + 150, pane!.y + 45, { steps: 5 })
  await page.mouse.up()
  await expect.poll(camera).not.toBe(zoom)
  expect(
    await page
      .locator(".react-flow")
      .evaluate((el) => el.getAnimations({ subtree: true }).length),
  ).toBe(0)
})
