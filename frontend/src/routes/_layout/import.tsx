import { createFileRoute } from "@tanstack/react-router"
import { ImportWizard } from "@/components/ProcessMining/ImportWizard"

export const Route = createFileRoute("/_layout/import")({
  component: ImportWizard,
})
