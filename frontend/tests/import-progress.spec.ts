import { expect, type Locator, type Page, test } from "@playwright/test"
import type {
  ImportJobResponse,
  ImportPreviewResponse,
} from "../src/client/types.gen"

test.use({
  channel: process.env.PLAYWRIGHT_USE_CHROME === "1" ? "chrome" : undefined,
  colorScheme: "light",
  storageState: { cookies: [], origins: [] },
})

const importId = "df3c13ff-26ba-458a-a9c3-4f2dc4f56da7"
const jobId = "ddfc6faf-254d-424a-aed0-0ca1c6b0bd8e"
const logId = "2456b8eb-deeb-4614-aacb-f5d106892609"
const timestamp = "2026-12-11T10:00:00Z"
const fileName = "visual-test.csv"
const summary = { event_count: 600, case_count: 200, variant_count: 1 }
const preview: ImportPreviewResponse = {
  columns: [
    { index: 0, name: "case_id", data_type: "string" },
    { index: 1, name: "activity", data_type: "string" },
    { index: 2, name: "occurred_at", data_type: "datetime" },
  ],
  rows: [
    {
      row: 2,
      values: ["001", "Создание", timestamp],
      typed_values: ["001", "Создание", timestamp],
    },
  ],
}

async function mockImport(page: Page, quick = false) {
  await page.emulateMedia({ reducedMotion: "reduce" })
  let job: ImportJobResponse = {
    job_id: jobId,
    status: "running",
    stage: "reading",
    progress: { reading: { done: 240, total: null } },
  }

  await page.addInitScript(() =>
    localStorage.setItem("access_token", "mock-import-test"),
  )
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const endpoint = pathname.slice(pathname.indexOf("/api/v1/"))
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "authorization,content-type",
    }

    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers })
    }

    switch (endpoint) {
      case "/api/v1/users/me":
        return route.fulfill({
          headers,
          json: {
            email: "analyst@example.test",
            full_name: "Тестовый аналитик",
            is_superuser: false,
          },
        })
      case "/api/v1/imports":
        expect(request.method()).toBe("POST")
        return route.fulfill({
          status: 201,
          headers,
          json: {
            import_id: importId,
            file_name: fileName,
            format: "csv",
            sheet_names: [],
          },
        })
      case `/api/v1/imports/${importId}/preview`:
        return route.fulfill({ headers, json: preview })
      case `/api/v1/imports/${importId}/commit`:
        expect(request.method()).toBe("POST")
        expect(searchParams.get("background")).toBe("true")
        expect(request.postDataJSON().mapping).toMatchObject({
          case_id: 0,
          activity: 1,
          occurred_at: 2,
        })
        return route.fulfill({ status: 202, headers, json: { job_id: jobId } })
      case `/api/v1/import-jobs/${jobId}`:
        return route.fulfill({ headers, json: job })
      case "/api/v1/logs":
        return route.fulfill({
          headers,
          json: {
            items: [
              {
                log_id: logId,
                file_name: fileName,
                timezone: "UTC",
                ...summary,
              },
            ],
            page: 1,
            page_size: 100,
            total: 1,
          },
        })
      case `/api/v1/logs/${logId}/analysis`:
        return route.fulfill({
          headers,
          json: { summary, graph: { nodes: [], edges: [] }, variants: [] },
        })
      case `/api/v1/logs/${logId}/variants/search`:
        return route.fulfill({
          headers,
          json: { summary, page: 1, page_size: 10, total: 0, items: [] },
        })
      default:
        throw new Error(`Запрос к API без тестового ответа: ${pathname}`)
    }
  })

  await page.goto("/import")
  await page.getByLabel("Файл журнала").setInputFiles({
    name: fileName,
    mimeType: "text/csv",
    buffer: Buffer.from(
      `case_id,activity,occurred_at\n001,Создание,${timestamp}\n`,
    ),
  })
  if (quick) {
    await page
      .getByRole("button", { name: "Проверить распознанные колонки" })
      .click()
    await expect(
      page.getByRole("region", { name: "Распознанные колонки" }),
    ).toContainText("ID экземпляра · case_id")
    await page
      .getByRole("button", { name: "Импортировать и открыть анализ" })
      .click()
  } else {
    for (const name of [
      "Настроить типы",
      "Назначить роли",
      "К завершению",
      "Импортировать журнал",
    ]) {
      await page.getByRole("button", { name, exact: true }).click()
    }
  }

  return (next: Omit<ImportJobResponse, "job_id">) => {
    job = { job_id: jobId, ...next }
  }
}

async function expectVisibleFill(bar: Locator, percent: number) {
  await expect(bar).toHaveAttribute("aria-valuenow", String(percent))
  await expect
    .poll(() =>
      bar.evaluate((track) => {
        const fill = track.firstElementChild
        if (!fill) return -1
        return Math.round(
          (100 * fill.getBoundingClientRect().width) /
            track.getBoundingClientRect().width,
        )
      }),
    )
    .toBe(percent)
}

test("три полоски показывают текущий этап и фактическую ширину заполнения", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const setJob = await mockImport(page)
  const progress = page.getByRole("region", { name: "Прогресс импорта" })
  const reading = progress.getByRole("progressbar", { name: "Читаем файл" })
  const validating = progress.getByRole("progressbar", {
    name: "Проверяем данные",
  })
  const saving = progress.getByRole("progressbar", { name: "Сохраняем журнал" })

  await expect(progress.getByRole("progressbar")).toHaveCount(3)
  await expect(reading).toHaveAttribute("data-indeterminate", "true")
  await expect(progress.getByText("Строк: 240")).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Импортируем…" }),
  ).toBeDisabled()
  await testInfo.attach("01-reading", {
    body: await progress.screenshot(),
    contentType: "image/png",
  })

  setJob({
    status: "running",
    stage: "validating",
    progress: {
      reading: { done: 600, total: 600 },
      validating: { done: 600, total: 1200 },
    },
  })
  await expectVisibleFill(reading, 100)
  await expectVisibleFill(validating, 50)
  await expectVisibleFill(saving, 0)
  await testInfo.attach("02-validating", {
    body: await progress.screenshot(),
    contentType: "image/png",
  })

  setJob({
    status: "running",
    stage: "saving",
    progress: { saving: { done: 601, total: 801 } },
  })
  await expectVisibleFill(saving, 75)
  await testInfo.attach("03-saving", {
    body: await progress.screenshot(),
    contentType: "image/png",
  })

  setJob({
    status: "running",
    stage: "saving",
    progress: { saving: { done: 801, total: 801 } },
  })
  await expectVisibleFill(saving, 99)
  await expect(progress.getByText("Подтверждаем запись…")).toBeVisible()

  setJob({
    status: "completed",
    stage: "saving",
    result: { log_id: logId, event_count: 600, case_count: 200, warnings: [] },
  })
  await expectVisibleFill(saving, 100)
  await expect(progress.getByText("Журнал готов")).toBeVisible()
  await expect(page).toHaveURL(/\/import$/)
  await testInfo.attach("04-completed", {
    body: await page.locator(".pm-import-finish-card").screenshot(),
    contentType: "image/png",
  })
  await page.getByRole("link", { name: "Открыть анализ" }).click()
  await expect(page).toHaveURL(new RegExp(`/logs/${logId}$`))
})

test("на узком экране полоски стоят друг под другом и видна ошибка импорта", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const setJob = await mockImport(page)
  const progress = page.getByRole("region", { name: "Прогресс импорта" })
  setJob({
    status: "failed",
    stage: "validating",
    progress: { validating: { done: 600, total: 1200 } },
    error: {
      code: "invalid_event_rows",
      message: "Исправьте ошибки в журнале.",
      error_count: 1,
      errors: [{ row: 512, column_index: 2, message: "Неверная дата." }],
    },
  })

  await expect(progress.getByText("Импорт остановлен")).toBeVisible()
  await expect(
    progress.getByRole("progressbar", { name: "Проверяем данные" }),
  ).toHaveAttribute("data-failed", "true")
  await expect(
    page.getByText("Строка 512, колонка 3. Неверная дата."),
  ).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Импортировать журнал" }),
  ).toBeEnabled()
  await expect(page).toHaveURL(/\/import$/)

  const [reading, validating, saving] = await progress
    .getByRole("progressbar")
    .evaluateAll((bars) =>
      bars.map((bar) => {
        const { left, right, top, bottom } = bar.getBoundingClientRect()
        return { left, right, top, bottom }
      }),
    )
  expect(reading.bottom).toBeLessThan(validating.top)
  expect(validating.bottom).toBeLessThan(saving.top)
  for (const bar of [reading, validating, saving]) {
    expect(bar.left).toBeGreaterThanOrEqual(0)
    expect(bar.right).toBeLessThanOrEqual(390)
    expect(bar.left).toBe(reading.left)
    expect(bar.right).toBe(reading.right)
  }
  await testInfo.attach("04-mobile-error", {
    body: await page.locator(".pm-import-card").screenshot(),
    contentType: "image/png",
  })
})

test("переходит на карту после импорта с распознанными колонками", async ({
  page,
}) => {
  const setJob = await mockImport(page, true)
  setJob({
    status: "completed",
    stage: "saving",
    result: { log_id: logId, event_count: 600, case_count: 200, warnings: [] },
  })
  await expect(page).toHaveURL(new RegExp(`/logs/${logId}$`))
})
