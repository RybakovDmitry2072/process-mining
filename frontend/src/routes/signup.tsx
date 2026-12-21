import { Input } from "@chakra-ui/react"
import {
  createFileRoute,
  Link as RouterLink,
  redirect,
} from "@tanstack/react-router"
import { type SubmitHandler, useForm } from "react-hook-form"
import type { UserRegister } from "@/client"
import { AuthPage } from "@/components/ProcessMining/Brand"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { PasswordInput } from "@/components/ui/password-input"
import useAuth, { isLoggedIn } from "@/hooks/useAuth"
import { confirmPasswordRules, emailPattern, passwordRules } from "@/utils"

export const Route = createFileRoute("/signup")({
  component: SignUp,
  beforeLoad: async () => {
    if (isLoggedIn()) {
      throw redirect({
        to: "/logs",
      })
    }
  },
})

interface UserRegisterForm extends UserRegister {
  confirm_password: string
}

function SignUp() {
  const { signUpMutation } = useAuth()
  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors },
  } = useForm<UserRegisterForm>({
    mode: "onBlur",
    criteriaMode: "all",
    defaultValues: {
      email: "",
      full_name: "",
      password: "",
      confirm_password: "",
    },
  })

  const onSubmit: SubmitHandler<UserRegisterForm> = (data) => {
    signUpMutation.mutate(data)
  }

  return (
    <AuthPage>
      <form className="pm-card pm-auth-card" onSubmit={handleSubmit(onSubmit)}>
        <h1>Регистрация</h1>
        <Field
          label="Имя и фамилия"
          invalid={!!errors.full_name}
          errorText={errors.full_name?.message}
        >
          <Input
            minLength={3}
            {...register("full_name", {
              required: "Введите имя",
            })}
            placeholder="Имя и фамилия"
            type="text"
          />
        </Field>

        <Field
          label="Электронная почта"
          invalid={!!errors.email}
          errorText={errors.email?.message}
        >
          <Input
            {...register("email", {
              required: "Введите электронную почту",
              pattern: {
                ...emailPattern,
                message: "Некорректный адрес электронной почты",
              },
            })}
            placeholder="name@example.com"
            type="email"
          />
        </Field>
        <PasswordInput
          type="password"
          {...register("password", passwordRules())}
          fieldLabel="Пароль"
          autoComplete="new-password"
          placeholder="Пароль"
          errors={errors}
        />
        <PasswordInput
          type="confirm_password"
          {...register("confirm_password", confirmPasswordRules(getValues))}
          fieldLabel="Повторите пароль"
          autoComplete="new-password"
          placeholder="Повторите пароль"
          errors={errors}
        />
        <Button
          className="pm-btn pm-primary"
          type="submit"
          loading={signUpMutation.isPending}
        >
          Зарегистрироваться
        </Button>
        <p>
          Уже есть аккаунт?{" "}
          <RouterLink viewTransition to="/login" className="main-link">
            Войти
          </RouterLink>
        </p>
      </form>
    </AuthPage>
  )
}
