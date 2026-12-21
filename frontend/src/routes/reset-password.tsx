import { useMutation } from "@tanstack/react-query"
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { type SubmitHandler, useForm } from "react-hook-form"
import { type ApiError, LoginService, type NewPassword } from "@/client"
import { AuthPage } from "@/components/ProcessMining/Brand"
import { Button } from "@/components/ui/button"
import { PasswordInput } from "@/components/ui/password-input"
import { isLoggedIn } from "@/hooks/useAuth"
import useCustomToast from "@/hooks/useCustomToast"
import { confirmPasswordRules, handleError, passwordRules } from "@/utils"

interface NewPasswordForm extends NewPassword {
  confirm_password: string
}

export const Route = createFileRoute("/reset-password")({
  component: ResetPassword,
  beforeLoad: async () => {
    if (isLoggedIn()) {
      throw redirect({
        to: "/logs",
      })
    }
  },
})

function ResetPassword() {
  const {
    register,
    handleSubmit,
    getValues,
    reset,
    formState: { errors },
  } = useForm<NewPasswordForm>({
    mode: "onBlur",
    criteriaMode: "all",
    defaultValues: {
      new_password: "",
    },
  })
  const { showSuccessToast } = useCustomToast()
  const navigate = useNavigate()

  const resetPassword = async (data: NewPassword) => {
    const token = new URLSearchParams(window.location.search).get("token")
    if (!token) return
    await LoginService.resetPassword({
      requestBody: { new_password: data.new_password, token: token },
    })
  }

  const mutation = useMutation({
    mutationFn: resetPassword,
    onSuccess: () => {
      showSuccessToast("Пароль изменён.")
      reset()
      navigate({ to: "/login" })
    },
    onError: (err: ApiError) => {
      handleError(err)
    },
  })

  const onSubmit: SubmitHandler<NewPasswordForm> = async (data) => {
    mutation.mutate(data)
  }

  return (
    <AuthPage>
      <form className="pm-card pm-auth-card" onSubmit={handleSubmit(onSubmit)}>
        <h1>Сменить пароль</h1>
        <PasswordInput
          type="new_password"
          errors={errors}
          {...register("new_password", passwordRules())}
          fieldLabel="Новый пароль"
          autoComplete="new-password"
          placeholder="Новый пароль"
        />
        <PasswordInput
          type="confirm_password"
          errors={errors}
          {...register("confirm_password", confirmPasswordRules(getValues))}
          fieldLabel="Повторите пароль"
          autoComplete="new-password"
          placeholder="Повторите пароль"
        />
        <Button
          className="pm-btn pm-primary"
          type="submit"
          loading={mutation.isPending}
        >
          Сменить пароль
        </Button>
      </form>
    </AuthPage>
  )
}
