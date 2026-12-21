import {
  FiCheckCircle,
  FiCornerUpLeft,
  FiGitBranch,
  FiGitMerge,
  FiPlayCircle,
  FiRepeat,
  FiSquare,
} from "react-icons/fi"
import type { OperationRole } from "./operationRoles"

const icons = {
  start: FiPlayCircle,
  main: FiSquare,
  split: FiGitBranch,
  merge: FiGitMerge,
  return: FiCornerUpLeft,
  loop: FiRepeat,
  end: FiCheckCircle,
}

export const roleNames: Record<OperationRole, string> = {
  start: "Начало процесса",
  main: "Операция",
  split: "Развилка",
  merge: "Объединение веток",
  return: "Возврат",
  loop: "Самопереход",
  end: "Завершение процесса",
}

export function ActivityIcon({ role }: { role: OperationRole }) {
  const Icon = icons[role]
  return <Icon aria-hidden="true" />
}
