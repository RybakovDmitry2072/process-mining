import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useForm } from "react-hook-form"
import {
  type ConnectionDetails,
  type ConnectionInput,
  SourcesService,
} from "@/client"
import { ChoiceField } from "../ChoiceField"
import { Problem } from "../Shared"

export const sourceKinds: [ConnectionInput["kind"], string][] = [
  ["postgresql", "PostgreSQL"],
  ["mysql", "MySQL"],
  ["mariadb", "MariaDB"],
  ["mssql", "Microsoft SQL Server"],
  ["oracle", "Oracle Database"],
]

const ports = {
  postgresql: 5432,
  mysql: 3306,
  mariadb: 3306,
  mssql: 1433,
  oracle: 1521,
}

export function ConnectionForm({
  source,
  onClose,
  onSaved,
}: {
  source?: ConnectionDetails
  onClose: () => void
  onSaved: (source: ConnectionDetails) => void
}) {
  const cache = useQueryClient()
  const { register, handleSubmit, watch, setValue } = useForm<ConnectionInput>({
    defaultValues: source
      ? {
          name: source.name,
          kind: source.kind,
          host: source.host,
          port: source.port,
          database: source.database,
          username: source.username,
          tls: source.tls,
          oracle_mode: source.oracle_mode,
          password: "",
        }
      : {
          name: "",
          kind: "postgresql",
          host: "",
          port: 5432,
          database: "",
          username: "",
          password: "",
          tls: true,
          oracle_mode: "service",
        },
  })
  const kind = watch("kind")
  const save = useMutation({
    mutationFn: (values: ConnectionInput) => {
      const body = { ...values }
      if (source && !body.password) delete body.password
      return source
        ? SourcesService.updateSource({
            connectionId: source.id,
            requestBody: body,
          })
        : SourcesService.createSource({ requestBody: body })
    },
    onSuccess: async (saved) => {
      await cache.invalidateQueries({ queryKey: ["sources"] })
      cache.removeQueries({ queryKey: ["source", saved.id] })
      onSaved(saved)
    },
  })

  return (
    <form
      className="pm-card pm-data-form"
      onSubmit={handleSubmit((values) => save.mutate(values))}
    >
      <h2>{source ? "Редактировать подключение" : "Новое подключение"}</h2>
      <p className="pm-subtitle">
        Используйте учётную запись с правами чтения нужных таблиц и
        представлений.
      </p>
      <fieldset className="pm-data-form" disabled={save.isPending}>
        <label className="pm-data-field">
          Название источника
          <input required maxLength={120} {...register("name")} />
        </label>
        <ChoiceField
          title="СУБД"
          value={kind}
          options={sourceKinds}
          onChange={(value) => {
            setValue("kind", value)
            setValue("port", ports[value])
          }}
        />
        <div className="pm-source-form-grid">
          <label className="pm-data-field">
            Сервер
            <input required maxLength={255} {...register("host")} />
          </label>
          <label className="pm-data-field">
            Порт
            <input
              type="number"
              required
              min={1}
              max={65535}
              {...register("port", { valueAsNumber: true })}
            />
          </label>
        </div>
        {kind === "oracle" && (
          <ChoiceField
            title="Адресация Oracle"
            value={watch("oracle_mode")}
            options={[
              ["service", "Имя сервиса"],
              ["sid", "SID"],
            ]}
            onChange={(value) => setValue("oracle_mode", value)}
          />
        )}
        <label className="pm-data-field">
          {kind === "oracle" ? "Сервис или SID" : "База данных"}
          <input required maxLength={255} {...register("database")} />
        </label>
        <label className="pm-data-field">
          Пользователь
          <input
            required
            maxLength={255}
            autoComplete="off"
            {...register("username")}
          />
        </label>
        <label className="pm-data-field">
          Пароль
          <input
            type="password"
            autoComplete="new-password"
            {...register("password")}
            placeholder={
              source?.has_password ? "Сохранён. Введите новый для замены" : ""
            }
          />
        </label>
        <label className="pm-inline">
          <input type="checkbox" {...register("tls")} /> Защищённое соединение
          TLS
        </label>
      </fieldset>
      {save.isError && (
        <Problem
          error={save.error}
          fallback="Не удалось сохранить подключение."
        />
      )}
      <div className="pm-inline">
        <button
          type="button"
          className="pm-btn"
          disabled={save.isPending}
          onClick={onClose}
        >
          Отмена
        </button>
        <button
          type="submit"
          className="pm-btn pm-primary"
          disabled={save.isPending}
        >
          {save.isPending ? "Сохранение…" : "Сохранить подключение"}
        </button>
      </div>
    </form>
  )
}
