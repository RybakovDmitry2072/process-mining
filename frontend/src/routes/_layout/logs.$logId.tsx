import { createFileRoute } from "@tanstack/react-router"
import { AnalysisScreen } from "@/components/ProcessMining/AnalysisScreen"

export const Route = createFileRoute("/_layout/logs/$logId")({
  component: LogRoute,
})

function LogRoute() {
  const { logId } = Route.useParams()
  return <AnalysisScreen key={logId} logId={logId} />
}
