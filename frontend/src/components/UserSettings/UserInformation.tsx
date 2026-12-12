import {
  Box,
  Button,
  Container,
  Flex,
  Heading,
  Input,
  Text,
} from "@chakra-ui/react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { type SubmitHandler, useForm } from "react-hook-form"

import {
  type ApiError,
  type UserPublic,
  UsersService,
  type UserUpdateMe,
} from "@/client"
import useAuth from "@/hooks/useAuth"
import useCustomToast from "@/hooks/useCustomToast"
import { emailPattern, handleError } from "@/utils"
import { Field } from "../ui/field"

const UserInformation = () => {
  const queryClient = useQueryClient()
  const { showSuccessToast } = useCustomToast()
  const [editMode, setEditMode] = useState(false)
  const { user: currentUser } = useAuth()
  const {
    register,
    handleSubmit,
    reset,
    getValues,
    formState: { isSubmitting, errors, isDirty },
  } = useForm<UserPublic>({
    mode: "onBlur",
    criteriaMode: "all",
    defaultValues: {
      full_name: currentUser?.full_name,
      email: currentUser?.email,
    },
  })

  const mutation = useMutation({
    mutationFn: (data: UserUpdateMe) =>
      UsersService.updateUserMe({ requestBody: data }),
    onSuccess: (user) => {
      queryClient.setQueryData(["currentUser"], user)
      void queryClient.invalidateQueries({ queryKey: ["users"] })
      reset({ full_name: user.full_name, email: user.email })
      setEditMode(false)
      showSuccessToast("Профиль обновлён.")
    },
    onError: (err: ApiError) => {
      handleError(err)
    },
  })

  const onSubmit: SubmitHandler<UserUpdateMe> = async (data) => {
    if (!editMode) return
    await mutation.mutateAsync(data).catch(() => undefined)
  }

  const onCancel = () => {
    reset()
    setEditMode(false)
  }

  return (
    <Container maxW="full">
      <Heading size="sm" py={4}>
        Контактные данные
      </Heading>
      <Box
        w={{ sm: "full", md: "sm" }}
        as="form"
        onSubmit={handleSubmit(onSubmit)}
      >
        <Field label="Имя">
          {editMode ? (
            <Input
              {...register("full_name", { maxLength: 30 })}
              type="text"
              size="md"
            />
          ) : (
            <Text
              fontSize="md"
              py={2}
              color={!currentUser?.full_name ? "gray" : "inherit"}
              truncate
              maxW="sm"
            >
              {currentUser?.full_name || "—"}
            </Text>
          )}
        </Field>
        <Field
          mt={4}
          label="Электронная почта"
          invalid={!!errors.email}
          errorText={errors.email?.message}
        >
          {editMode ? (
            <Input
              {...register("email", {
                required: "Введите электронную почту",
                pattern: {
                  ...emailPattern,
                  message: "Некорректный адрес электронной почты",
                },
              })}
              type="email"
              size="md"
            />
          ) : (
            <Text fontSize="md" py={2} truncate maxW="sm">
              {currentUser?.email}
            </Text>
          )}
        </Field>
        <Flex mt={4} gap={3}>
          {editMode ? (
            <>
              <Button
                className="pm-btn pm-primary"
                type="submit"
                loading={isSubmitting}
                disabled={!isDirty || !getValues("email")}
              >
                Сохранить
              </Button>
              <Button
                className="pm-btn"
                type="button"
                onClick={onCancel}
                disabled={isSubmitting}
              >
                Отмена
              </Button>
            </>
          ) : (
            <Button
              className="pm-btn pm-primary"
              type="button"
              onClick={() => {
                reset({
                  full_name: currentUser?.full_name,
                  email: currentUser?.email,
                })
                setEditMode(true)
              }}
            >
              Редактировать
            </Button>
          )}
        </Flex>
      </Box>
    </Container>
  )
}

export default UserInformation
