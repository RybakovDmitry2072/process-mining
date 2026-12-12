import { Input } from "@chakra-ui/react"
import {
  createFileRoute,
  Link as RouterLink,
  redirect,
} from "@tanstack/react-router"
import { useId } from "react"
import { type SubmitHandler, useForm } from "react-hook-form"

import type { Body_login_login_access_token as AccessToken } from "@/client"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { PasswordInput } from "@/components/ui/password-input"
import useAuth, { isLoggedIn } from "@/hooks/useAuth"
import "@/components/ProcessMining/mining.css"
import { emailPattern, passwordRules } from "../utils"

export const Route = createFileRoute("/login")({
  component: Login,
  beforeLoad: async () => {
    if (isLoggedIn()) {
      throw redirect({
        to: "/logs",
      })
    }
  },
})

function Login() {
  const passwordId = useId()
  const { loginMutation, error, resetError } = useAuth()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<AccessToken>({
    mode: "onBlur",
    criteriaMode: "all",
    defaultValues: {
      username: "",
      password: "",
    },
  })

  const onSubmit: SubmitHandler<AccessToken> = async (data) => {
    if (isSubmitting) return

    resetError()

    try {
      await loginMutation.mutateAsync(data)
    } catch {
      // error is handled by useAuth hook
    }
  }

  return (
    <div className="pm pm-auth">
      <header className="pm-header">
        <div className="pm-brand">
          <span aria-hidden="true">PM</span>Process Mining
        </div>
      </header>
      <main className="pm-auth-main">
        <form
          className="pm-card pm-auth-card"
          onSubmit={handleSubmit(onSubmit)}
        >
          <h1>Вход в Process Mining</h1>
          <Field
            label="Электронная почта"
            invalid={!!errors.username}
            errorText={errors.username?.message || error}
          >
            <Input
              {...register("username", {
                required: "Введите электронную почту",
                pattern: {
                  ...emailPattern,
                  message: "Некорректный адрес электронной почты",
                },
              })}
              placeholder="name@example.com"
              type="email"
              autoComplete="username"
            />
          </Field>
          <div className="pm-auth-password">
            <label htmlFor={passwordId}>Пароль</label>
            <PasswordInput
              id={passwordId}
              type="password"
              autoComplete="current-password"
              {...register("password", {
                ...passwordRules(),
                required: "Введите пароль",
                minLength: {
                  value: 8,
                  message: "Пароль должен содержать не менее 8 символов",
                },
              })}
              placeholder="Пароль"
              errors={errors}
            />
          </div>
          <RouterLink to="/recover-password" className="pm-auth-recover">
            Забыли пароль?
          </RouterLink>
          <Button
            className="pm-btn pm-primary"
            type="submit"
            loading={isSubmitting}
            size="md"
          >
            Войти
          </Button>
          <p>
            Нет аккаунта?{" "}
            <RouterLink to="/signup">Зарегистрироваться</RouterLink>
          </p>
        </form>
      </main>
    </div>
  )
}
