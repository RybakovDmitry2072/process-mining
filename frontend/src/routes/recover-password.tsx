import { Input } from "@chakra-ui/react"
import { useMutation } from "@tanstack/react-query"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { type SubmitHandler, useForm } from "react-hook-form"
import { type ApiError, LoginService } from "@/client"
import { AuthPage } from "@/components/ProcessMining/Brand"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { isLoggedIn } from "@/hooks/useAuth"
import useCustomToast from "@/hooks/useCustomToast"
import { emailPattern, handleError } from "@/utils"

interface FormData {
  email: string
}

export const Route = createFileRoute("/recover-password")({
  component: RecoverPassword,
  beforeLoad: async () => {
    if (isLoggedIn()) {
      throw redirect({
        to: "/logs",
      })
    }
  },
})

function RecoverPassword() {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormData>()
  const { showSuccessToast } = useCustomToast()

  const recoverPassword = async (data: FormData) => {
    await LoginService.recoverPassword({
      email: data.email,
    })
  }

  const mutation = useMutation({
    mutationFn: recoverPassword,
    onSuccess: () => {
      showSuccessToast("Письмо со ссылкой отправлено.")
      reset()
    },
    onError: (err: ApiError) => {
      handleError(err)
    },
  })

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    mutation.mutate(data)
  }

  return (
    <AuthPage>
      <form className="pm-card pm-auth-card" onSubmit={handleSubmit(onSubmit)}>
        <h1>Восстановление пароля</h1>
        <p>Укажите почту аккаунта, чтобы получить ссылку для смены пароля.</p>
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
        <Button
          className="pm-btn pm-primary"
          type="submit"
          loading={mutation.isPending}
        >
          Отправить ссылку
        </Button>
      </form>
    </AuthPage>
  )
}
