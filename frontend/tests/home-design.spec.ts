import { expect, test } from "@playwright/test"

test.use({ storageState: { cookies: [], origins: [] } })

for (const width of [390, 1440]) {
  test(`Карта и подсказки после повторных нажатий · ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto("/")
    const sample = page.getByRole("region", { name: "Пример карты процесса" })
    const time = sample.getByRole("button", { name: "Время" })
    const count = sample.getByRole("button", { name: "Частота" })
    await time.click()
    for (const button of [count, time, count, time])
      await button.dispatchEvent("click")
    await expect(time).toHaveAttribute("aria-pressed", "true")
    await expect(sample.getByText("32 мин")).toBeVisible()
    const edit = sample.getByRole("button", { name: /Доработка/ })
    await edit.click()
    await expect(sample.getByText(/На доработку ушли/)).toBeVisible()
    await edit.click()
    await expect(sample.getByText(/На доработку ушли/)).toHaveCount(0)
    const trigger = page.getByRole("button", { name: "Как это работает" })
    await trigger.click()
    const dialog = page.getByRole("dialog", { name: "Как это работает" })
    await expect(dialog).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(trigger).toBeFocused()
    await expect(dialog).toBeHidden()
    const question = page.getByText("Какие файлы можно загрузить?")
    await question.scrollIntoViewIfNeeded()
    await question.click()
    await question.dispatchEvent("click")
    await question.dispatchEvent("click")
    await expect(page.getByText(/^Подойдут CSV/)).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width)
    await page.getByRole("link", { name: "Открыть журналы" }).click()
    await expect(page).toHaveURL(/\/login$/)
  })
}

test("При отключённом движении карта остаётся доступной", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/")
  await expect(page.getByRole("button", { name: /Доработка/ })).toBeVisible()
  await page.getByRole("button", { name: "Время" }).click()
  await expect(page.getByText("12 мин")).toBeVisible()
  expect(
    await page
      .locator(".pm-home")
      .evaluate((el) => el.getAnimations({ subtree: true }).length),
  ).toBe(0)
})
