import { useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Archive,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleParking,
  FolderKanban,
  MoreHorizontal,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
} from "lucide-react";
import type { Bot, Project, ProjectPatch, Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { byRecent, chatRollup, chatsIn, projectRollup } from "../../lib/bots";
import { tint } from "../../lib/states";
import { fmtRel } from "../../lib/time";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { PROJECT_TABS, useUi, type ProjectTab } from "../../state/ui";
import { BotTile } from "../common/BotTile";
import { DeleteButton } from "../common/DeleteButton";
import { StateDot } from "../common/StateBadge";
import { btnCls, btnPrimaryCls, Empty, inputCls, PageHeader, Panel, SectionTitle } from "../common/ui";
import { FolderSection } from "./FolderSection";
import { AccessPanel, BudgetPanel, FilesPanel, NotesPanel, RoutineList, SecretsPanel, WorkPanel } from "../panels";

const TAB_LABEL: Record<ProjectTab, string> = {
  chats: "Chats",
  work: "Work",
  files: "Files",
  notes: "Notes",
  access: "Access",
  budget: "Budget",
  routines: "Routines",
};

const menuItem =
  "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-ink-soft outline-none data-[highlighted]:bg-hover data-[highlighted]:text-ink";

function ProjectTile({ project, size = 36 }: { project: Project; size?: number }) {
  return (
    <span
      className="tint grid shrink-0 place-items-center rounded-lg"
      style={{ ...tint(project.color), width: size, height: size }}
    >
      <FolderKanban style={{ width: size * 0.5, height: size * 0.5 }} />
    </span>
  );
}

function PendingBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span
      title={`${count} waiting on you`}
      className="shrink-0 rounded-full bg-warn-bg px-1.5 text-[10.5px] font-medium tabular-nums text-warn-ink"
    >
      {count}
    </span>
  );
}

function ProjectCard({ snap, project }: { snap: Snapshot; project: Project }) {
  const setView = useUi((s) => s.setView);
  const rollup = projectRollup(snap, project);
  return (
    <button
      onClick={() => setView({ kind: "projects", projectId: project.id })}
      className="flex flex-col rounded-xl border border-line bg-panel p-4 text-left transition-colors hover:border-accent/50"
    >
      <span className="flex items-center gap-3">
        <ProjectTile project={project} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold">{project.name}</span>
          <span className="block truncate text-[12px] text-ink-faint">
            {rollup.line} · active {fmtRel(project.lastActivityAt)}
          </span>
        </span>
        <PendingBadge count={rollup.pendingCards} />
        {project.pinned && <Pin aria-label="Pinned" className="h-3.5 w-3.5 shrink-0 text-accent-ink" />}
      </span>
      <span className="mt-3 block space-y-1.5">
        {rollup.chats.slice(0, 3).map((chat) => (
          <span key={chat.id} className="flex items-center gap-2 text-[12.5px]">
            <StateDot state={chatRollup(snap, chat).state} />
            <span className="min-w-0 truncate">{chat.name}</span>
          </span>
        ))}
        {rollup.chats.length > 3 && <span className="block text-[12px] text-ink-faint">and {rollup.chats.length - 3} more</span>}
        {rollup.chats.length === 0 && <span className="block text-[12.5px] text-ink-faint">No chats yet.</span>}
      </span>
    </button>
  );
}

const Cards = ({ snap, projects }: { snap: Snapshot; projects: Project[] }) => (
  <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
    {projects.map((project) => (
      <ProjectCard key={project.id} snap={snap} project={project} />
    ))}
  </div>
);

function ProjectGrid({ snap }: { snap: Snapshot }) {
  const setNewProjectOpen = useUi((s) => s.setNewProjectOpen);
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const needle = query.trim().toLowerCase();
  const matches = snap.projects
    .filter((p) => !needle || `${p.name} ${p.brief}`.toLowerCase().includes(needle))
    .sort(byRecent);
  const active = matches.filter((p) => p.status === "active");
  const parked = matches.filter((p) => p.status === "parked");
  const archived = matches.filter((p) => p.status === "archived");
  const archivedOpen = showArchived || Boolean(needle);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Projects">
        <input
          type="search"
          aria-label="Search projects"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search projects"
          className={cn(inputCls, "w-52 py-1.5")}
        />
        <button onClick={() => setNewProjectOpen(true)} className={cn(btnPrimaryCls, "flex shrink-0 items-center gap-1.5")}>
          <Plus className="h-3.5 w-3.5" /> New project
        </button>
      </PageHeader>
      <div className="@container min-h-0 flex-1 overflow-y-auto bg-canvas/40 p-6">
        <div className="mx-auto max-w-4xl">
          {active.length > 0 && (
            <>
              <SectionTitle>Active</SectionTitle>
              <Cards snap={snap} projects={active} />
            </>
          )}
          {parked.length > 0 && (
            <>
              <SectionTitle>Parked</SectionTitle>
              <Cards snap={snap} projects={parked} />
            </>
          )}
          {archived.length > 0 && (
            <>
              <button
                onClick={() => setShowArchived(!showArchived)}
                aria-expanded={archivedOpen}
                className="mb-2 mt-6 flex items-center gap-1 text-[13px] font-semibold"
              >
                {archivedOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Archived ({archived.length})
              </button>
              {archivedOpen && <Cards snap={snap} projects={archived} />}
            </>
          )}
          {matches.length === 0 && <Empty>{needle ? "No projects match." : "No projects yet."}</Empty>}
        </div>
      </div>
    </div>
  );
}

function ChatRow({ snap, chat, readOnly }: { snap: Snapshot; chat: Bot; readOnly: boolean }) {
  const setView = useUi((s) => s.setView);
  const rollup = chatRollup(snap, chat);
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
      <button onClick={() => setView({ kind: "chat", chatId: chat.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <BotTile bot={chat} size={30} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{chat.name}</span>
          <span className="block truncate text-[11.5px] text-ink-faint">
            {rollup.line} · {fmtRel(chat.lastActivityAt)}
          </span>
        </span>
      </button>
      <PendingBadge count={rollup.pendingCards} />
      <StateDot state={rollup.state} />
      {!readOnly && !chat.archivedAt && (
        <button
          title={chat.pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
          aria-pressed={chat.pinned}
          onClick={() => backend.updateBot(chat.id, { pinned: !chat.pinned })}
          className={cn("rounded-lg p-1.5 hover:bg-hover", chat.pinned ? "text-accent-ink" : "text-ink-faint hover:text-ink")}
        >
          {chat.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
        </button>
      )}
    </div>
  );
}

/** Saves on blur. The draft only exists while editing, so outside changes still show. */
function InlineField({
  label,
  value,
  placeholder,
  multiline,
  readOnly,
  onSave,
}: {
  label: string;
  value: string;
  placeholder: string;
  multiline?: boolean;
  readOnly: boolean;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const props = {
    "aria-label": label,
    value: draft ?? value,
    placeholder,
    readOnly,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: () => {
      if (draft !== null && draft.trim() !== value) onSave(draft.trim());
      setDraft(null);
    },
  };
  return multiline ? (
    <textarea {...props} rows={4} className={inputCls} />
  ) : (
    <input {...props} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} className={cn(inputCls, "font-mono text-[12px]")} />
  );
}

function ChatsTab({ snap, project, readOnly }: { snap: Snapshot; project: Project; readOnly: boolean }) {
  const [showArchived, setShowArchived] = useState(false);
  const chats = chatsIn(snap, project.id, true);
  const open = chats.filter((c) => !c.archivedAt);
  const archived = chats.filter((c) => c.archivedAt);
  const save = (patch: ProjectPatch) => backend.updateProject(project.id, patch);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-3xl">
        <SectionTitle>Brief</SectionTitle>
        <InlineField
          label="Brief"
          value={project.brief}
          placeholder="What is this project for?"
          multiline
          readOnly={readOnly}
          onSave={(brief) => save({ brief })}
        />

        <SectionTitle>Repo</SectionTitle>
        <InlineField
          label="Repo"
          value={project.repo ?? ""}
          placeholder="No repo"
          readOnly={readOnly}
          onSave={(repo) => save({ repo: repo || null })}
        />
        <FolderSection project={project} readOnly={readOnly} />

        <SectionTitle>Chats</SectionTitle>
        <Panel>
          {open.map((chat) => (
            <ChatRow key={chat.id} snap={snap} chat={chat} readOnly={readOnly} />
          ))}
          {open.length === 0 && <Empty>No chats yet.</Empty>}
        </Panel>
        {archived.length > 0 && (
          <>
            <button
              onClick={() => setShowArchived(!showArchived)}
              aria-expanded={showArchived}
              className="mt-4 flex items-center gap-1 text-[12.5px] text-ink-soft hover:text-ink"
            >
              {showArchived ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Archived chats ({archived.length})
            </button>
            {showArchived && (
              <Panel className="mt-2">
                {archived.map((chat) => (
                  <ChatRow key={chat.id} snap={snap} chat={chat} readOnly={readOnly} />
                ))}
              </Panel>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ProjectMenu({ project }: { project: Project }) {
  const save = (patch: ProjectPatch) => backend.updateProject(project.id, patch);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button title="More" className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[170px] rounded-xl border border-line bg-panel p-1 shadow-xl">
          {project.status === "active" && (
            <>
              <DropdownMenu.Item className={menuItem} onSelect={() => save({ paused: !project.paused })}>
                {project.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {project.paused ? "Resume" : "Pause"}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={menuItem} onSelect={() => save({ status: "parked" })}>
                <CircleParking className="h-3.5 w-3.5" /> Park
              </DropdownMenu.Item>
            </>
          )}
          {project.status !== "active" && (
            <DropdownMenu.Item className={menuItem} onSelect={() => save({ status: "active" })}>
              <RotateCcw className="h-3.5 w-3.5" /> Reopen
            </DropdownMenu.Item>
          )}
          {project.status !== "archived" && (
            <DropdownMenu.Item className={menuItem} onSelect={() => save({ status: "archived" })}>
              <Archive className="h-3.5 w-3.5" /> Archive
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function ProjectPage({ snap, project, tab }: { snap: Snapshot; project: Project; tab: ProjectTab }) {
  const setView = useUi((s) => s.setView);
  const readOnly = project.status === "archived";
  const scope = { snap, projectId: project.id, readOnly };
  const statusLabel =
    project.status === "parked" ? "Parked" : project.status === "archived" ? "Archived" : project.paused ? "Paused" : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex min-h-[52px] shrink-0 items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <button
          onClick={() => setView({ kind: "projects" })}
          className="flex items-center gap-1 rounded-lg py-1 pl-1 pr-2 text-[12.5px] text-ink-soft hover:bg-hover hover:text-ink"
        >
          <ChevronLeft className="h-4 w-4" /> Projects
        </button>
        <ProjectTile project={project} size={28} />
        <span className="min-w-0 truncate text-[14px] font-semibold">{project.name}</span>
        {statusLabel && <span className="shrink-0 rounded-full bg-chip px-2 py-0.5 text-[11px] text-ink-soft">{statusLabel}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!readOnly && (
            <button
              title={project.pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
              aria-pressed={project.pinned}
              onClick={() => backend.updateProject(project.id, { pinned: !project.pinned })}
              className={cn("rounded-lg p-1.5 hover:bg-hover", project.pinned ? "text-accent-ink" : "text-ink-faint hover:text-ink")}
            >
              {project.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            </button>
          )}
          <ProjectMenu project={project} />
          {!readOnly && (
            <button
              onClick={() => setView({ kind: "new-chat", projectId: project.id })}
              className={cn(btnPrimaryCls, "flex items-center gap-1.5")}
            >
              <Plus className="h-3.5 w-3.5" /> New chat
            </button>
          )}
        </div>
      </header>
      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-panel px-4">
        {PROJECT_TABS.map((t) => (
          <button
            key={t}
            onClick={() => setView({ kind: "projects", projectId: project.id, tab: t })}
            aria-current={t === tab ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-[12.5px] font-medium",
              t === tab ? "border-accent text-ink" : "border-transparent text-ink-soft hover:text-ink",
            )}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>
      {readOnly && (
        <div className="flex shrink-0 items-center gap-3 border-b border-line bg-warn-bg px-5 py-2 text-[12.5px] text-warn-ink">
          <span className="min-w-0 flex-1">This project is archived and read only.</span>
          <button onClick={() => backend.updateProject(project.id, { status: "active" })} className={cn(btnCls, "bg-panel")}>
            Reopen
          </button>
          <DeleteButton
            name={project.name}
            loses={`Its chats, notes, secrets, routines and files on the server go with it.${project.localFolder ? " The linked folder on your computer stays." : ""}`}
            onDelete={() => {
              setView({ kind: "projects" });
              backend.removeProject(project.id);
            }}
          />
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col bg-canvas/40">
        {tab === "chats" && <ChatsTab snap={snap} project={project} readOnly={readOnly} />}
        {tab === "work" && <WorkPanel {...scope} />}
        {tab === "files" && <FilesPanel {...scope} />}
        {tab === "notes" && <NotesPanel {...scope} noun="note" />}
        {tab === "access" && (
          <AccessPanel snap={snap} targetId={project.id} readOnly={readOnly}>
            <SecretsPanel project={project} readOnly={readOnly} />
          </AccessPanel>
        )}
        {tab === "budget" && (
          <BudgetPanel
            snap={snap}
            kind="project"
            target={project}
            readOnly={readOnly}
            onChange={(patch) => backend.updateProject(project.id, patch)}
          />
        )}
        {tab === "routines" && <RoutineList {...scope} />}
      </div>
    </div>
  );
}

export function ProjectsView({ projectId, tab = "chats" }: { projectId?: string; tab?: ProjectTab }) {
  const snap = useSnapshot();
  if (!snap) return <div className="grid flex-1 place-items-center text-ink-soft">Loading…</div>;
  const project = projectId ? snap.projects.find((p) => p.id === projectId) : undefined;
  return project ? (
    <ProjectPage key={project.id} snap={snap} project={project} tab={tab} />
  ) : (
    <ProjectGrid snap={snap} />
  );
}
