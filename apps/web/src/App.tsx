import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { applyEvents, type OpsEvent, type Snapshot } from "@agentic-ops/shared";
import { backend } from "./state/backend";
import { useUi } from "./state/ui";
import { snapshotKey } from "./hooks/useSnapshot";
import { Sidebar } from "./components/sidebar/Sidebar";
import { ChatView } from "./components/chat/ChatView";
import { DirectorView } from "./components/director/DirectorView";
import { TeamsView } from "./components/teams/TeamsView";
import { WorkBoard } from "./components/board/WorkBoard";
import { ComputerPanel } from "./components/computer/ComputerPanel";
import { TakeoverModal } from "./components/computer/TakeoverModal";
import { SpawnTeamModal } from "./components/teams/SpawnTeamModal";
import { BotEditorModal } from "./components/bots/BotEditorModal";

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
        {view.kind === "chat" && <ChatView agentId={view.agentId} />}
        {view.kind === "director" && <DirectorView />}
        {view.kind === "teams" && <TeamsView selectedTeamId={view.teamId} />}
        {view.kind === "board" && <WorkBoard />}
      </main>
      <ComputerPanel />
      <TakeoverModal />
      <SpawnTeamModal />
      <BotEditorModal />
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