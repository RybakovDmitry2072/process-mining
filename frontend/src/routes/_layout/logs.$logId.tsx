import { createFileRoute } from "@tanstack/react-router"
import { AnalysisScreen } from "@/components/ProcessMining/AnalysisScreen"

export const Route = createFileRoute("/_layout/logs/$logId")({
  validateSearch: (search: Record<string, unknown>): { view?: "statistics" } =>
    search.view === "statistics" ? { view: "statistics" } : {},
  component: LogRoute,
})

function LogRoute() {
  const { logId } = Route.useParams()
  const { view } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AnalysisScreen
      key={logId}
      logId={logId}
      statisticsOpen={view === "statistics"}
      setStatisticsOpen={(open) => {
        void navigate({
          search: open ? { view: "statistics" } : {},
          replace: true,
        })
      }}
    />
  )
}
