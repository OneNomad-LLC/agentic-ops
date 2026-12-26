import type { OpenFile } from "../lib/files";
import type { Bot } from "@agentic-ops/shared";
import { create } from "zustand";

export const PROJECT_TABS = ["chats", "work", "files", "notes", "access", "budget", "routines"] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

export const AGENT_TABS = ["chat", "work", "memory", "files", "access", "budget", "routines"] as const;
export type AgentTab = (typeof AGENT_TABS)[number];

export const CHAT_TABS = ["chat", "subchats", "files"] as const;
export type ChatTab = (typeof CHAT_TABS)[number];

export const DIRECTOR_TABS = ["chat", "logs", "settings"] as const;
export type DirectorTab = (typeof DIRECTOR_TABS)[number];

export const SETTINGS_TABS = ["about", "agents", "connections", "computers", "notifications", "usage", "security", "backups", "updates", "activity", "appearance", "reset"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export type View =
  | { kind: "director"; tab?: DirectorTab }
  | { kind: "new-chat"; projectId?: string }
  | { kind: "chat"; chatId: string; tab?: ChatTab; subchatId?: string }
  | { kind: "agent"; agentId: string; tab?: AgentTab }
  | { kind: "projects"; projectId?: string; tab?: ProjectTab }
  | { kind: "inbox" }
  | { kind: "board" }
  | { kind: "routines" }
  | { kind: "search" };

/** Where a new routine starts: exactly one of the two, or neither to pick in the dialog. */
export interface RoutineScope {
  projectId?: string;
  agentId?: string;
}

/** What a menu asks before it goes on. */
export type Question =
  | { kind: "delete"; name: string; /** What goes with it, as a sentence. */ loses: string; run: () => void }
  | { kind: "rename"; name: string; save: (name: string) => void }
  | { kind: "template"; agent: Bot };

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
  /** Opening a view closes Settings, so links inside Settings land on the page behind it. */
  setView: (view: View) => void;
  /** The open Settings tab, or null when Settings is closed. */
  settingsTab: SettingsTab | null;
  setSettingsTab: (tab: SettingsTab | null) => void;
  /** The chat or sub-chat whose computer is open in the side panel. */
  computerBotId: string | null;
  setComputerBotId: (botId: string | null) => void;
  takeoverBotId: string | null;
  setTakeoverBotId: (botId: string | null) => void;
  newProjectOpen: boolean;
  setNewProjectOpen: (open: boolean) => void;
  newAgentOpen: boolean;
  /** The project a new agent starts out in, when it was asked for there. */
  newAgentProject: string | null;
  setNewAgentOpen: (open: boolean, projectId?: string) => void;
  newRoutineOpen: boolean;
  newRoutineScope: RoutineScope;
  setNewRoutineOpen: (open: boolean, scope?: RoutineScope) => void;
  /** The agent or the Director whose name, icon and instructions are being edited. */
  editBotId: string | null;
  setEditBotId: (botId: string | null) => void;
  /** The owner asked the desktop app to update, so it restarts when that is done. */
  appUpdating: boolean;
  setAppUpdating: (on: boolean) => void;
  /** The file that is open over the app. */
  reading: OpenFile | null;
  read: (file: OpenFile | null) => void;
  question: Question | null;
  ask: (question: Question | null) => void;
  collapsed: Record<string, boolean>;
  toggleCollapsed: (id: string) => void;
  /** Pinned projects opened or closed by hand. Unset follows whether the project is the one open. */
  projectOpen: Record<string, boolean>;
  setProjectOpen: (projectId: string, open: boolean) => void;
  /** Sidebar sections the owner has closed, kept across reloads. */
  closedSections: SidebarSection[];
  toggleSection: (section: SidebarSection) => void;
}

export type SidebarSection = "agents" | "pinned" | "recents";

function initialClosedSections(): SidebarSection[] {
  try {
    const saved = JSON.parse(localStorage.getItem("sidebar-closed") ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export const useUi = create<UiState>((set) => ({
  theme: initialTheme(),
  setTheme: (theme) => {
    applyTheme(theme);
    set({ theme });
  },
  view: { kind: "director" },
  setView: (view) => set({ view, settingsTab: null }),
  settingsTab: null,
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  computerBotId: null,
  setComputerBotId: (computerBotId) => set({ computerBotId }),
  takeoverBotId: null,
  setTakeoverBotId: (takeoverBotId) => set({ takeoverBotId }),
  newProjectOpen: false,
  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
  newAgentOpen: false,
  newAgentProject: null,
  setNewAgentOpen: (newAgentOpen, projectId) => set({ newAgentOpen, newAgentProject: projectId ?? null }),
  newRoutineOpen: false,
  newRoutineScope: {},
  setNewRoutineOpen: (newRoutineOpen, scope = {}) => set({ newRoutineOpen, newRoutineScope: newRoutineOpen ? scope : {} }),
  editBotId: null,
  setEditBotId: (editBotId) => set({ editBotId }),
  appUpdating: false,
  setAppUpdating: (appUpdating) => set({ appUpdating }),
  reading: null,
  read: (reading) => set({ reading }),
  question: null,
  ask: (question) => set({ question }),
  collapsed: {},
  toggleCollapsed: (id) => set((state) => ({ collapsed: { ...state.collapsed, [id]: !state.collapsed[id] } })),
  projectOpen: {},
  setProjectOpen: (projectId, open) => set((state) => ({ projectOpen: { ...state.projectOpen, [projectId]: open } })),
  closedSections: initialClosedSections(),
  toggleSection: (section) =>
    set((state) => {
      const closedSections = state.closedSections.includes(section)
        ? state.closedSections.filter((s) => s !== section)
        : [...state.closedSections, section];
      try {
        localStorage.setItem("sidebar-closed", JSON.stringify(closedSections));
      } catch {
        // Private windows can refuse storage; the sections still toggle for this visit.
      }
      return { closedSections };
    }),
}));
