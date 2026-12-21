import { expect, test } from "@playwright/test"
import { createUser } from "./utils/privateApi.ts"
import { randomEmail, randomPassword } from "./utils/random"
import { logInUser, logOutUser } from "./utils/user"

const tabs = ["Личные данные", "Пароль"]

test("Profile and admin open different Process Mining screens", async ({
  page,
}) => {
  await page.goto("/logs")
  await page.getByTestId("user-menu").click()
  await page.getByRole("menuitem", { name: "Мой профиль" }).click()
  await expect(page).toHaveURL("/settings")
  await expect(page.getByRole("heading", { name: "Мой профиль" })).toBeVisible()

  await page.getByTestId("user-menu").click()
  await page.getByRole("menuitem", { name: "Админка" }).click()
  await expect(page).toHaveURL(/\/admin(?:\?|$)/)
  await expect(
    page.getByRole("heading", { name: "Управление пользователями" }),
  ).toBeVisible()
})

test("Profile switches the theme and keeps it across pages and reloads", async ({
  page,
}) => {
  await page.goto("/settings")
  await page.getByRole("button", { name: "Тёмная тема" }).click()
  await expect(page.locator("html")).toHaveClass(/\bdark\b/)
  await expect(page.locator(".pm-account-card")).toHaveCSS(
    "background-color",
    "rgb(27, 37, 53)",
  )

  await page.goto("/logs")
  await expect(page.locator("html")).toHaveClass(/\bdark\b/)
  await page.reload()
  await expect(page.locator(".pm")).toHaveCSS(
    "background-color",
    "rgb(16, 23, 36)",
  )

  await page.goto("/settings")
  await page.getByRole("button", { name: "Светлая тема" }).click()
  await expect(page.locator("html")).toHaveClass(/\blight\b/)
  await expect(page.locator(".pm-account-card")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  )
})

// User Information

test("My profile tab is active by default", async ({ page }) => {
  await page.goto("/settings")
  await expect(
    page.getByRole("tab", { name: "Личные данные" }),
  ).toHaveAttribute("aria-selected", "true")
})

test("All tabs are visible", async ({ page }) => {
  await page.goto("/settings")
  for (const tab of tabs) {
    await expect(page.getByRole("tab", { name: tab })).toBeVisible()
  }
})

test.describe("Edit user full name and email successfully", () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test("Edit user name with a valid name", async ({ page }) => {
    const email = randomEmail()
    const updatedName = "Test User 2"
    const password = randomPassword()

    await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Личные данные" }).click()
    await page.getByRole("button", { name: "Редактировать" }).click()
    await page.getByLabel("Имя").fill(updatedName)
    await page.getByRole("button", { name: "Сохранить" }).click()
    await expect(page.getByText("Профиль обновлён.")).toBeVisible()
    // Check if the new name is displayed on the page
    await expect(
      page.getByLabel("Личные данные").getByText(updatedName, { exact: true }),
    ).toBeVisible()
  })

  test("Edit user email with a valid email", async ({ page }) => {
    const email = randomEmail()
    const updatedEmail = randomEmail()
    const password = randomPassword()

    await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Личные данные" }).click()
    await page.getByRole("button", { name: "Редактировать" }).click()
    await page.getByLabel("Электронная почта").fill(updatedEmail)
    await page.getByRole("button", { name: "Сохранить" }).click()
    await expect(page.getByText("Профиль обновлён.")).toBeVisible()
    await expect(
      page.getByLabel("Личные данные").getByText(updatedEmail, { exact: true }),
    ).toBeVisible()
  })
})

test.describe("Edit user with invalid data", () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test("Edit user email with an invalid email", async ({ page }) => {
    const email = randomEmail()
    const password = randomPassword()
    const invalidEmail = ""

    await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Личные данные" }).click()
    await page.getByRole("button", { name: "Редактировать" }).click()
    await page.getByLabel("Электронная почта").fill(invalidEmail)
    await page.locator("body").click()
    await expect(page.getByText("Введите электронную почту")).toBeVisible()
  })

  test("Cancel edit action restores original name", async ({ page }) => {
    const email = randomEmail()
    const password = randomPassword()
    const updatedName = "Test User"

    const user = await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Личные данные" }).click()
    await page.getByRole("button", { name: "Редактировать" }).click()
    await page.getByLabel("Имя").fill(updatedName)
    await page.getByRole("button", { name: "Отмена" }).first().click()
    await expect(
      page
        .getByLabel("Личные данные")
        .getByText(user.full_name as string, { exact: true }),
    ).toBeVisible()
  })

  test("Cancel edit action restores original email", async ({ page }) => {
    const email = randomEmail()
    const password = randomPassword()
    const updatedEmail = randomEmail()

    await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Личные данные" }).click()
    await page.getByRole("button", { name: "Редактировать" }).click()
    await page.getByLabel("Электронная почта").fill(updatedEmail)
    await page.getByRole("button", { name: "Отмена" }).first().click()
    await expect(
      page.getByLabel("Личные данные").getByText(email, { exact: true }),
    ).toBeVisible()
  })
})

// Change Password

test.describe("Change password successfully", () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test("Update password successfully", async ({ page }) => {
    const email = randomEmail()
    const password = randomPassword()
    const NewPassword = randomPassword()

    await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Пароль" }).click()
    await page.getByPlaceholder("Текущий пароль").fill(password)
    await page
      .getByPlaceholder("Новый пароль", { exact: true })
      .fill(NewPassword)
    await page.getByPlaceholder("Повторите новый пароль").fill(NewPassword)
    await page.getByRole("button", { name: "Сохранить" }).click()
    await expect(page.getByText("Пароль обновлён.")).toBeVisible()

    await logOutUser(page)

    // Check if the user can log in with the new password
    await logInUser(page, email, NewPassword)
  })
})

test.describe("Change password with invalid data", () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test("Update password with weak passwords", async ({ page }) => {
    const email = randomEmail()
    const password = randomPassword()
    const weakPassword = "weak"

    await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Пароль" }).click()
    await page.getByPlaceholder("Текущий пароль").fill(password)
    await page
      .getByPlaceholder("Новый пароль", { exact: true })
      .fill(weakPassword)
    await page.getByPlaceholder("Повторите новый пароль").fill(weakPassword)
    await expect(
      page.getByText("Пароль должен содержать не менее 8 символов"),
    ).toBeVisible()
  })

  test("New password and confirmation password do not match", async ({
    page,
  }) => {
    const email = randomEmail()
    const password = randomPassword()
    const newPassword = randomPassword()
    const confirmPassword = randomPassword()

    await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Пароль" }).click()
    await page.getByPlaceholder("Текущий пароль").fill(password)
    await page
      .getByPlaceholder("Новый пароль", { exact: true })
      .fill(newPassword)
    await page.getByPlaceholder("Повторите новый пароль").fill(confirmPassword)
    await page.getByLabel("Пароль", { exact: true }).locator("form").click()
    await expect(page.getByText("Пароли не совпадают")).toBeVisible()
  })

  test("Current password and new password are the same", async ({ page }) => {
    const email = randomEmail()
    const password = randomPassword()

    await createUser({ email, password })

    // Log in the user
    await logInUser(page, email, password)

    await page.goto("/settings")
    await page.getByRole("tab", { name: "Пароль" }).click()
    await page.getByPlaceholder("Текущий пароль").fill(password)
    await page.getByPlaceholder("Новый пароль", { exact: true }).fill(password)
    await page.getByPlaceholder("Повторите новый пароль").fill(password)
    await page.getByRole("button", { name: "Сохранить" }).click()
    await expect(
      page.getByText("New password cannot be the same as the current one"),
    ).toBeVisible()
  })
})
