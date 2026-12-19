import { create } from "zustand";

export const TEAM_TABS = ["chat", "workers", "work", "files", "notes", "access", "budget", "routines"] as const;
export type TeamTab = (typeof TEAM_TABS)[number];

export const SETTINGS_TABS = ["connections", "usage", "activity", "appearance"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export type View =
  | { kind: "director" }
  | { kind: "projects"; projectId?: string }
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
  setTheme: (theme: Theme) => void;
  view: View;
  setView: (view: View) => void;
  /** The bot whose computer is open in the side panel. */
  computerAgentId: string | null;
  setComputerAgentId: (agentId: string | null) => void;
  takeoverAgentId: string | null;
  setTakeoverAgentId: (agentId: string | null) => void;
  newTeamOpen: boolean;
  /** The project a new team should start in, when opened from a project page. */
  newTeamProjectId: string | null;
  setNewTeamOpen: (open: boolean, projectId?: string | null) => void;
  newProjectOpen: boolean;
  setNewProjectOpen: (open: boolean) => void;
  newRoutineOpen: boolean;
  /** The team a new routine should start on, when opened from a team page. */
  newRoutineTeamId: string | null;
  setNewRoutineOpen: (open: boolean, teamId?: string | null) => void;
  editAgentId: string | null;
  setEditAgentId: (agentId: string | null) => void;
  collapsed: Record<string, boolean>;
  toggleCollapsed: (id: string) => void;
}

export const useUi = create<UiState>((set) => ({
  theme: initialTheme(),
  setTheme: (theme) => {
    applyTheme(theme);
    set({ theme });
  },
  view: { kind: "director" },
  setView: (view) => set({ view }),
  computerAgentId: null,
  setComputerAgentId: (computerAgentId) => set({ computerAgentId }),
  takeoverAgentId: null,
  setTakeoverAgentId: (takeoverAgentId) => set({ takeoverAgentId }),
  newTeamOpen: false,
  newTeamProjectId: null,
  setNewTeamOpen: (newTeamOpen, projectId = null) => set({ newTeamOpen, newTeamProjectId: newTeamOpen ? projectId : null }),
  newProjectOpen: false,
  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
  newRoutineOpen: false,
  newRoutineTeamId: null,
  setNewRoutineOpen: (newRoutineOpen, teamId = null) => set({ newRoutineOpen, newRoutineTeamId: newRoutineOpen ? teamId : null }),
  editAgentId: null,
  setEditAgentId: (editAgentId) => set({ editAgentId }),
  collapsed: {},
  toggleCollapsed: (id) => set((state) => ({ collapsed: { ...state.collapsed, [id]: !state.collapsed[id] } })),
}));
