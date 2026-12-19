import { create } from "zustand";

export const TEAM_TABS = ["chat", "workers", "work", "files", "notes", "access", "budget", "routines"] as const;
export type TeamTab = (typeof TEAM_TABS)[number];

export const SETTINGS_TABS = ["connections", "usage", "activity"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export type View =
  | { kind: "director" }
  | { kind: "team"; teamId: string; memberId?: string; tab?: TeamTab }
  | { kind: "inbox" }
  | { kind: "board" }
  | { kind: "teams" }
  | { kind: "settings"; tab?: SettingsTab }
  | { kind: "routines" }
  | { kind: "search" };

export type Theme = "light" | "dark";

function initialTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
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
  /** The bot whose computer is open in the side panel. */
  computerAgentId: string | null;
  setComputerAgentId: (agentId: string | null) => void;
  takeoverAgentId: string | null;
  setTakeoverAgentId: (agentId: string | null) => void;
  newTeamOpen: boolean;
  setNewTeamOpen: (open: boolean) => void;
  editAgentId: string | null;
  setEditAgentId: (agentId: string | null) => void;
  collapsed: Record<string, boolean>;
  toggleCollapsed: (id: string) => void;
}

export const useUi = create<UiState>((set) => ({
  theme: initialTheme(),
  toggleTheme: () =>
    set((state) => {
      const theme: Theme = state.theme === "dark" ? "light" : "dark";
      applyTheme(theme);
      return { theme };
    }),
  view: { kind: "director" },
  setView: (view) => set({ view }),
  computerAgentId: null,
  setComputerAgentId: (computerAgentId) => set({ computerAgentId }),
  takeoverAgentId: null,
  setTakeoverAgentId: (takeoverAgentId) => set({ takeoverAgentId }),
  newTeamOpen: false,
  setNewTeamOpen: (newTeamOpen) => set({ newTeamOpen }),
  editAgentId: null,
  setEditAgentId: (editAgentId) => set({ editAgentId }),
  collapsed: {},
  toggleCollapsed: (id) => set((state) => ({ collapsed: { ...state.collapsed, [id]: !state.collapsed[id] } })),
}));
