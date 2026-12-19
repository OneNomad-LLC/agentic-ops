import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { applyEvents, type OpsEvent, type Snapshot } from "@agentic-ops/shared";
import { backend } from "./state/backend";
import { useUi } from "./state/ui";
import { snapshotKey } from "./hooks/useSnapshot";
import { Sidebar } from "./components/sidebar/Sidebar";
import { DirectorView } from "./components/director/DirectorView";
import { TeamView } from "./components/team/TeamView";
import { NewTeamModal } from "./components/team/NewTeamModal";
import { MemberEditor } from "./components/team/MemberEditor";
import { AllTeamsView, InboxView, RoutinesView, SearchView, SettingsView, WorkBoard } from "./components/screens/Screens";
import { ProjectsView } from "./components/screens/Projects";
import { NewProjectModal, NewRoutineModal } from "./components/screens/CreateModals";
import { ComputerPanel } from "./components/computer/ComputerPanel";
import { TakeoverModal } from "./components/computer/TakeoverModal";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      gcTime: Infinity,
    },
  },
});

function Shell() {
  const view = useUi((state) => state.view);

  useEffect(() => {
    return backend.subscribe((events: OpsEvent[]) => {
      queryClient.setQueryData<Snapshot>(snapshotKey, (prev) => (prev ? applyEvents(prev, events) : prev));
    });
  }, []);

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        {view.kind === "director" && <DirectorView />}
        {view.kind === "projects" && <ProjectsView projectId={view.projectId} />}
        {view.kind === "team" && <TeamView key={view.teamId} teamId={view.teamId} memberId={view.memberId} tab={view.tab} />}
        {view.kind === "inbox" && <InboxView />}
        {view.kind === "board" && <WorkBoard />}
        {view.kind === "teams" && <AllTeamsView />}
        {view.kind === "settings" && <SettingsView tab={view.tab} />}
        {view.kind === "routines" && <RoutinesView />}
        {view.kind === "search" && <SearchView />}
      </main>
      <ComputerPanel />
      <TakeoverModal />
      <NewTeamModal />
      <NewProjectModal />
      <NewRoutineModal />
      <MemberEditor />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Shell />
    </QueryClientProvider>
  );
}