import { create } from "zustand";

export type View =
  | { kind: "chat"; agentId: string }
  | { kind: "director" }
  | { kind: "teams"; teamId: string | null }
  | { kind: "board" };

export type Theme = "light" | "dark";

function initialTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem("theme", theme);
  } catch {
    // private mode: the choice just won't persist
  }
}

interface UiState {
  theme: Theme;
  toggleTheme: () => void;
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
  theme: initialTheme(),
  toggleTheme: () =>
    set((state) => {
      const theme: Theme = state.theme === "dark" ? "light" : "dark";
      applyTheme(theme);
      return { theme };
    }),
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