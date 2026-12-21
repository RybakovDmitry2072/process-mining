import { expect, type Page } from "@playwright/test"

export async function signUpNewUser(
  page: Page,
  name: string,
  email: string,
  password: string,
) {
  await page.goto("/signup")

  await page.getByPlaceholder("Имя и фамилия").fill(name)
  await page.getByPlaceholder("name@example.com").fill(email)
  await page.getByPlaceholder("Пароль", { exact: true }).fill(password)
  await page.getByPlaceholder("Повторите пароль").fill(password)
  await page.getByRole("button", { name: "Зарегистрироваться" }).click()
  await page.waitForURL("/login")
}

export async function logInUser(page: Page, email: string, password: string) {
  await page.goto("/login")

  await page.getByLabel("Электронная почта").fill(email)
  await page.getByLabel("Пароль", { exact: true }).fill(password)
  await page.getByRole("button", { name: "Войти" }).click()
  await page.waitForURL("/logs")
  await expect(
    page.getByRole("heading", { name: "Журналы событий" }),
  ).toBeVisible()
}

export async function logOutUser(page: Page) {
  await page.getByTestId("user-menu").click()
  await page.getByRole("menuitem", { name: "Выйти" }).click()
  await page.goto("/login")
}
