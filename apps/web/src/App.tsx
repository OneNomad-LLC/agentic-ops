import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { applyEvents, type OpsEvent, type Snapshot } from "@agentic-ops/shared";
import { backend, remote } from "./state/backend";
import { useUi } from "./state/ui";
import { followAddress } from "./state/place";
import { snapshotKey } from "./hooks/useSnapshot";
import { Sidebar } from "./components/sidebar/Sidebar";
import { DirectorView } from "./components/director/DirectorView";
import { NewChatView } from "./components/chat/NewChatView";
import { ChatView } from "./components/chat/ChatView";
import { ProjectsView } from "./components/projects/ProjectsView";
import { AgentView } from "./components/agent/AgentView";
import { Ask } from "./components/common/Ask";
import { FileReader } from "./components/files/FileReader";
import { UpdateLock } from "./components/common/UpdateLock";
import { BotEditor } from "./components/agent/BotEditor";
import { NewAgentModal } from "./components/agent/NewAgentModal";
import { InboxView, RoutinesView, SearchView, SettingsModal, WorkBoard } from "./components/screens/Screens";
import { NewProjectModal, NewRoutineModal } from "./components/screens/CreateModals";
import { ComputerPanel } from "./components/computer/ComputerPanel";
import { TakeoverModal } from "./components/computer/TakeoverModal";
import { Boot } from "./Boot";
import { useNotifications } from "./hooks/useNotifications";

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
  useNotifications();
  useEffect(followAddress, []);

  useEffect(() => {
    const stopEvents = backend.subscribe((events: OpsEvent[]) => {
      queryClient.setQueryData<Snapshot>(snapshotKey, (prev) => (prev ? applyEvents(prev, events) : prev));
    });
    const stopReset = remote?.onReset((snapshot) => queryClient.setQueryData<Snapshot>(snapshotKey, snapshot));
    return () => {
      stopEvents();
      stopReset?.();
    };
  }, []);

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        {view.kind === "director" && <DirectorView tab={view.tab} />}
        {view.kind === "new-chat" && <NewChatView key={view.projectId ?? ""} projectId={view.projectId} />}
        {view.kind === "chat" && <ChatView key={view.chatId} chatId={view.chatId} tab={view.tab} subchatId={view.subchatId} />}
        {view.kind === "agent" && <AgentView key={view.agentId} agentId={view.agentId} tab={view.tab} />}
        {view.kind === "projects" && <ProjectsView projectId={view.projectId} tab={view.tab} />}
        {view.kind === "inbox" && <InboxView />}
        {view.kind === "board" && <WorkBoard />}
        {view.kind === "routines" && <RoutinesView />}
        {view.kind === "search" && <SearchView />}
      </main>
      <ComputerPanel />
      <TakeoverModal />
      <NewProjectModal />
      <NewRoutineModal />
      <NewAgentModal />
      <BotEditor />
      <SettingsModal />
      <FileReader />
      <Ask />
      <UpdateLock />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Boot>
        <Shell />
      </Boot>
    </QueryClientProvider>
  );
}