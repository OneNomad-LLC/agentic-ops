import { create } from "zustand";

export type View =
  | { kind: "chat"; agentId: string }
  | { kind: "director" }
  | { kind: "teams"; teamId: string | null }
  | { kind: "board" };

interface UiState {
  view: View;
  setView: (view: View) => void;
  computerAgentId: string | null;
  setComputerAgentId: (agentId: string | null) => void;
  takeoverAgentId: string | null;
  setTakeoverAgentId: (agentId: string | null) => void;
  spawnTeamOpen: boolean;
  setSpawnTeamOpen: (open: boolean) => void;
  botEditorOpen: boolean;
  setBotEditorOpen: (open: boolean) => void;
  collapsedSections: Record<string, boolean>;
  toggleSection: (id: string) => void;
}

export const useUi = create<UiState>((set) => ({
  view: { kind: "chat", agentId: "a_kenji" },
  setView: (view) => set({ view }),
  computerAgentId: null,
  setComputerAgentId: (computerAgentId) => set({ computerAgentId }),
  takeoverAgentId: null,
  setTakeoverAgentId: (takeoverAgentId) => set({ takeoverAgentId }),
  spawnTeamOpen: false,
  setSpawnTeamOpen: (spawnTeamOpen) => set({ spawnTeamOpen }),
  botEditorOpen: false,
  setBotEditorOpen: (botEditorOpen) => set({ botEditorOpen }),
  collapsedSections: {},
  toggleSection: (id) =>
    set((state) => ({ collapsedSections: { ...state.collapsedSections, [id]: !state.collapsedSections[id] } })),
}));