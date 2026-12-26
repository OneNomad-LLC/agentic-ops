import {
  Archive,
  ArrowUpRight,
  BookmarkPlus,
  Bot as BotGlyph,
  CircleParking,
  CircleStop,
  Clock,
  Copy,
  Download,
  Eye,
  Flag,
  FolderGit2,
  Hand,
  KanbanSquare,
  Link,
  LogIn,
  Monitor,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Power,
  Radar,
  RotateCcw,
  SquarePen,
  TextCursorInput,
  Trash2,
  UserRound,
  Zap,
} from "lucide-react";
import { workStatuses, type Bot, type Connection, type FileEntry, type Machine, type Message, type Note, type Project, type Routine, type Rule, type Snapshot, type WorkItem } from "@agentic-ops/shared";
import { listedFile, shownFile, type OpenFile } from "./files";
import type { Menu, Spot } from "../components/common/Menu";
import { backend, remote } from "../state/backend";
import { useUi, type View } from "../state/ui";
import { WORK_STATUS_META } from "./states";

const ui = useUi.getState;
const copy = (text: string) => void navigator.clipboard?.writeText(text);
const isBusy = (bot: Bot) => bot.state === "thinking" || bot.state === "working";

/** Where a bot's conversation lives. A sub-chat is watched from its chat. */
export function conversationOf(bot: Bot): View {
  if (bot.kind === "director") return { kind: "director" };
  if (bot.kind === "agent") return { kind: "agent", agentId: bot.id };
  if (bot.kind === "subchat" && bot.parentId) return { kind: "chat", chatId: bot.parentId, tab: "subchats", subchatId: bot.id };
  return { kind: "chat", chatId: bot.id };
}

const open = (view: View, label = "Open") => ({ label, icon: ArrowUpRight, run: () => ui().setView(view) });
const pause = (paused: boolean, run: () => void) => ({ label: paused ? "Resume" : "Pause", icon: paused ? Play : Pause, run });
const pin = (pinned: boolean, run: () => void) => ({ label: pinned ? "Unpin from the sidebar" : "Pin to the sidebar", icon: pinned ? PinOff : Pin, run });
const rename = (name: string, save: (name: string) => void) => ({ label: "Rename", icon: TextCursorInput, run: () => ui().ask({ kind: "rename", name, save }) });
const stop = (bot: Bot) => isBusy(bot) && { label: "Stop", icon: CircleStop, run: () => backend.stopTurn(bot.id) };
const computer = (bot: Bot) => ({ label: "Show computer", icon: Monitor, run: () => ui().setComputerBotId(bot.id) });
const edit = (bot: Bot) => ({ label: "Edit", icon: Pencil, run: () => ui().setEditBotId(bot.id) });
const template = (agent: Bot) => ({ label: "Save as template", icon: BookmarkPlus, run: () => ui().ask({ kind: "template", agent }) });
const archive = (bot: Bot) => ({ label: bot.archivedAt ? "Reopen" : "Archive", icon: bot.archivedAt ? RotateCcw : Archive, run: () => backend.setBotArchived(bot.id, !bot.archivedAt) });

/** Asks once more, and leaves the page if it was the one of what is deleted. */
const remove = (name: string, loses: string, here: boolean, next: View, run: () => void) => ({
  label: "Delete",
  icon: Trash2,
  danger: true,
  run: () =>
    ui().ask({
      kind: "delete",
      name,
      loses,
      run: () => {
        if (here) ui().setView(next);
        run();
      },
    }),
});

/** Within its own page a menu does not offer to open it. */
interface Place {
  here?: boolean;
}

export function chatMenu(chat: Bot, { here, lead = false }: Place & { lead?: boolean } = {}): Menu {
  const { view } = ui();
  const live = !chat.archivedAt;
  return [
    [!here && open(conversationOf(chat)), live && computer(chat)],
    [
      live && pin(chat.pinned, () => backend.updateBot(chat.id, { pinned: !chat.pinned })),
      live && (chat.projectAgent || lead ? edit(chat) : rename(chat.name, (name) => backend.updateBot(chat.id, { name }))),
      live && pause(chat.paused, () => backend.updateBot(chat.id, { paused: !chat.paused })),
      stop(chat),
    ],
    [
      live && chat.projectId !== null && !chat.projectAgent && !lead && { label: "Make lead", icon: Flag, run: () => backend.updateProject(chat.projectId!, { leadId: chat.id }) },
      Boolean(chat.projectAgent) && template(chat),
      !lead && archive(chat),
      !live &&
        remove(
          chat.name,
          "The conversation and its sub-chats go with it. Files stay in the project's folder.",
          view.kind === "chat" && view.chatId === chat.id,
          chat.projectId ? { kind: "projects", projectId: chat.projectId } : { kind: "new-chat" },
          () => backend.removeBot(chat.id),
        ),
    ],
  ];
}

export function subchatMenu(sub: Bot): Menu {
  const live = !sub.archivedAt;
  return [
    [open(conversationOf(sub))],
    [
      live && { label: "Watch", icon: Eye, run: () => ui().setComputerBotId(sub.id) },
      live && { label: "Take over", icon: Hand, run: () => ui().setTakeoverBotId(sub.id) },
      stop(sub),
    ],
  ];
}

export function agentMenu(agent: Bot, { here }: Place = {}): Menu {
  const { view } = ui();
  const live = !agent.archivedAt;
  return [
    [!here && open(conversationOf(agent)), live && computer(agent)],
    [
      live && edit(agent),
      live && { label: "New routine", icon: Clock, run: () => ui().setNewRoutineOpen(true, { agentId: agent.id }) },
      live && pause(agent.paused, () => backend.updateBot(agent.id, { paused: !agent.paused })),
      stop(agent),
    ],
    [
      template(agent),
      archive(agent),
      !live &&
        remove(agent.name, "Its conversation, memory, routines and files go with it.", view.kind === "agent" && view.agentId === agent.id, { kind: "director" }, () =>
          backend.removeBot(agent.id),
        ),
    ],
  ];
}

export function directorMenu(snap: Snapshot, director: Bot): Menu {
  const { enabled } = snap.director.settings;
  return [
    [open({ kind: "director" }), { label: "Edit", icon: Pencil, run: () => ui().setEditBotId(director.id) }],
    [
      { label: "Ping now", icon: Zap, run: () => backend.pingDirector() },
      { label: "Run scan", icon: Radar, run: () => backend.runDirectorScan() },
      stop(director),
    ],
    [{ label: enabled ? "Turn off" : "Turn on", icon: Power, run: () => backend.updateDirectorSettings({ enabled: !enabled }) }],
  ];
}

export function projectMenu(project: Project, { here }: Place = {}): Menu {
  const { view } = ui();
  const { status } = project;
  const save = (patch: Parameters<typeof backend.updateProject>[1]) => backend.updateProject(project.id, patch);
  return [
    [
      !here && open({ kind: "projects", projectId: project.id }),
      status !== "archived" && { label: "New chat", icon: SquarePen, run: () => ui().setView({ kind: "new-chat", projectId: project.id }) },
      status !== "archived" && { label: "New agent", icon: BotGlyph, run: () => ui().setNewAgentOpen(true, project.id) },
      status !== "archived" && { label: "New routine", icon: Clock, run: () => ui().setNewRoutineOpen(true, { projectId: project.id }) },
    ],
    [
      status !== "archived" && pin(project.pinned, () => save({ pinned: !project.pinned })),
      status !== "archived" && rename(project.name, (name) => save({ name })),
      status === "active" && pause(project.paused, () => save({ paused: !project.paused })),
    ],
    [
      status === "active" && { label: "Park", icon: CircleParking, run: () => save({ status: "parked" }) },
      status !== "active" && { label: "Reopen", icon: RotateCcw, run: () => save({ status: "active" }) },
      status !== "archived" && { label: "Archive", icon: Archive, run: () => save({ status: "archived" }) },
      status === "archived" &&
        remove(project.name, projectLoses(project), view.kind === "projects" && view.projectId === project.id, { kind: "projects" }, () => backend.removeProject(project.id)),
    ],
  ];
}

export const projectLoses = (project: Project) =>
  `Its chats, notes, secrets, routines and files on the server go with it.${project.localFolder ? " The linked folder on your computer stays." : ""}`;

export function workMenu(snap: Snapshot, item: WorkItem, { here, readOnly }: Place & { readOnly?: boolean } = {}): Menu {
  const assignee = snap.bots.find((bot) => bot.id === item.assigneeId);
  return [
    [
      !readOnly && {
        label: "Move to",
        icon: KanbanSquare,
        actions: workStatuses.map((status) => ({ label: WORK_STATUS_META[status].label, icon: WORK_STATUS_META[status].color, on: status === item.status, run: () => backend.moveWorkItem(item.id, status) })),
      },
    ],
    [
      !here && item.projectId !== null && open({ kind: "projects", projectId: item.projectId, tab: "work" }, "Open project"),
      assignee !== undefined && { ...open(conversationOf(assignee), `Open ${assignee.name}`), icon: UserRound },
    ],
    [{ label: "Copy title", icon: Copy, run: () => copy(item.title) }],
  ];
}

export const noteMenu = (note: Note, edit?: () => void, readOnly?: boolean): Menu => [
  [!readOnly && edit !== undefined && { label: "Edit", icon: Pencil, run: edit }, { label: "Copy", icon: Copy, run: () => copy([note.title, note.body].filter(Boolean).join("\n\n")) }],
  [!readOnly && { label: "Delete", icon: Trash2, danger: true, run: () => backend.removeNote(note.id) }],
];

export const ruleMenu = (rule: Rule): Menu => [[{ label: "Remove", icon: Trash2, danger: true, run: () => backend.removeRule(rule.id) }]];

export const connectionMenu = (connection: Connection, { signIn, remove }: { signIn: () => void; remove: (() => void) | false }): Menu => [
  [
    connection.status !== "connected" && { label: "Sign in again", icon: LogIn, run: signIn },
    connection.page !== undefined && { label: "Choose repositories", icon: FolderGit2, run: () => void window.open(connection.page, "_blank", "noreferrer") },
    { label: connection.enabled ? "Turn off" : "Turn on", icon: Power, run: () => backend.setConnectionEnabled(connection.id, !connection.enabled) },
  ],
  [remove !== false && { label: "Remove", icon: Trash2, danger: true, run: remove }],
];

export const renameMachine = (machine: Machine) => rename(machine.name, (name) => backend.renameMachine(machine.id, name)).run();

/** free: it is away and nothing uses it. */
export const machineMenu = (machine: Machine, free: boolean): Menu => [
  [{ label: "Rename", icon: TextCursorInput, run: () => renameMachine(machine) }],
  [free && { label: "Remove", icon: Trash2, danger: true, run: () => backend.removeMachine(machine.id) }],
];

export const routineMenu = (routine: Routine, { here, readOnly }: Place & { readOnly?: boolean } = {}): Menu => [
  [
    !here && routine.projectId !== null && open({ kind: "projects", projectId: routine.projectId, tab: "routines" }, "Open project"),
    !here && routine.agentId !== null && open({ kind: "agent", agentId: routine.agentId, tab: "routines" }, "Open agent"),
    !readOnly && pause(routine.paused, () => backend.setRoutinePaused(routine.id, !routine.paused)),
  ],
  [!readOnly && { label: "Remove", icon: Trash2, danger: true, run: () => backend.removeRoutine(routine.id) }],
];

const readMenu = (file: OpenFile): Menu[number] => [
  file.view !== "none" && { label: "Open", icon: Eye, run: () => ui().read(file) },
  file.url !== null && { label: "Download", icon: Download, run: () => window.location.assign(file.url!) },
  { label: "Copy path", icon: Copy, run: () => copy(file.path) },
];

export function fileMenu(snap: Snapshot, file: FileEntry): Menu {
  const author = snap.bots.find((bot) => bot.id === file.byId);
  return [
    readMenu(listedFile(file)),
    [author !== undefined && open(conversationOf(author), `Open ${author.name}`)],
  ];
}

/** What a message says, as it is copied. */
function textOf(message: Message): string {
  if (message.kind === "tool") return [message.call.summary, message.call.input, message.call.output].filter(Boolean).join("\n\n");
  if (message.kind === "event" && message.changes) return message.changes.files.map(({ path }) => path).join("\n");
  if (message.kind === "file") return message.path;
  return message.kind === "card" ? "" : message.text;
}

export function messageMenu(message: Message, { selected, link }: Spot, bot?: Bot): Menu {
  if (message.kind === "file") return [readMenu(shownFile(message, bot))];
  const text = textOf(message);
  const { call } = message.kind === "tool" ? message : { call: null };
  return [
    [
      link !== null && { label: "Open link", icon: ArrowUpRight, run: () => window.open(link, "_blank", "noopener,noreferrer") },
      link !== null && { label: "Copy link", icon: Link, run: () => copy(link) },
    ],
    [
      selected !== "" && { label: "Copy selection", icon: Copy, run: () => copy(selected) },
      call === null && text !== "" && { label: message.kind === "event" && message.changes ? "Copy file names" : "Copy message", icon: Copy, run: () => copy(text) },
      Boolean(call?.input) && { label: "Copy input", icon: Copy, run: () => copy(call?.input ?? "") },
      Boolean(call?.output) && { label: "Copy result", icon: Copy, run: () => copy(call?.output ?? "") },
      call !== null && !call.input && !call.output && { label: "Copy", icon: Copy, run: () => copy(call.summary) },
    ],
  ];
}
