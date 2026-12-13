import { Box, Button, Container, Heading, VStack } from "@chakra-ui/react"
import { useMutation } from "@tanstack/react-query"
import { type SubmitHandler, useForm } from "react-hook-form"

import { type ApiError, type UpdatePassword, UsersService } from "@/client"
import useCustomToast from "@/hooks/useCustomToast"
import { confirmPasswordRules, handleError, passwordRules } from "@/utils"
import { PasswordInput } from "../ui/password-input"

interface UpdatePasswordForm extends UpdatePassword {
  confirm_password: string
}

const ChangePassword = () => {
  const { showSuccessToast } = useCustomToast()
  const {
    register,
    handleSubmit,
    reset,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<UpdatePasswordForm>({
    mode: "onBlur",
    criteriaMode: "all",
  })

  const mutation = useMutation({
    mutationFn: (data: UpdatePassword) =>
      UsersService.updatePasswordMe({ requestBody: data }),
    onSuccess: () => {
      showSuccessToast("Пароль обновлён.")
      reset()
    },
    onError: (err: ApiError) => {
      handleError(err)
    },
  })

  const onSubmit: SubmitHandler<UpdatePasswordForm> = async (data) => {
    mutation.mutate(data)
  }

  return (
    <Container maxW="full">
      <Heading size="sm" py={4}>
        Изменение пароля
      </Heading>
      <Box
        className="pm-password-form"
        as="form"
        onSubmit={handleSubmit(onSubmit)}
      >
        <VStack gap={4} w={{ base: "100%", md: "sm" }}>
          <PasswordInput
            type="current_password"
            {...register("current_password", passwordRules())}
            placeholder="Текущий пароль"
            autoComplete="current-password"
            errors={errors}
          />
          <PasswordInput
            type="new_password"
            {...register("new_password", passwordRules())}
            placeholder="Новый пароль"
            autoComplete="new-password"
            errors={errors}
          />
          <PasswordInput
            type="confirm_password"
            {...register("confirm_password", confirmPasswordRules(getValues))}
            placeholder="Повторите новый пароль"
            autoComplete="new-password"
            errors={errors}
          />
        </VStack>
        <Button
          className="pm-btn pm-primary"
          mt={4}
          type="submit"
          loading={isSubmitting}
        >
          Сохранить
        </Button>
      </Box>
    </Container>
  )
}
export default ChangePassword
