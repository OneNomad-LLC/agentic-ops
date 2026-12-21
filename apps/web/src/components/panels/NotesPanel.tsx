import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { Note, Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { noteMenu } from "../../lib/menus";
import { fmtRel } from "../../lib/time";
import { backend } from "../../state/backend";
import { RightClick } from "../common/Menu";
import { btnCls, btnPrimaryCls, Empty, inputCls, Panel, SectionTitle } from "../common/ui";
import { authorName, iconBtnCls, linkCls, rowCls, Wrap } from "./shared";

interface Scope {
  projectId: string | null;
  botId: string | null;
}

function NoteEditor({ scope, note, onDone }: { scope: Scope; note?: Note; onDone: () => void }) {
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  return (
    <div className={cn(rowCls, "space-y-2 py-4")}>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className={inputCls} />
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        placeholder="What should be remembered?"
        className={inputCls}
      />
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button
          disabled={!title.trim()}
          onClick={() => {
            backend.saveNote({ id: note?.id, ...scope, title: title.trim(), body: body.trim() });
            onDone();
          }}
          className={btnPrimaryCls}
        >
          Save
        </button>
      </div>
    </div>
  );
}

interface Props {
  snap: Snapshot;
  projectId?: string;
  botId?: string;
  readOnly?: boolean;
  noun: "note" | "memory";
}

export function NotesPanel({ snap, projectId, botId, readOnly, noun }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const scope: Scope = { projectId: projectId ?? null, botId: projectId ? null : (botId ?? null) };
  const notes = snap.notes.filter((n) => (projectId ? n.projectId === projectId : n.botId === botId));
  const memory = noun === "memory";
  return (
    <Wrap>
      <SectionTitle
        right={
          !readOnly && (
            <button onClick={() => setEditing("new")} className={linkCls}>
              <Plus className="h-3 w-3" /> {memory ? "Add to memory" : "Add a note"}
            </button>
          )
        }
      >
        {memory ? "Memory" : "Notes"}
      </SectionTitle>
      <p className="mb-3 text-[12.5px] text-ink-soft">
        {memory ? "What it remembers. Nothing here is shared with anyone else." : "Facts about this project. They stay in this project."}
      </p>
      <Panel>
        {editing === "new" && <NoteEditor scope={scope} onDone={() => setEditing(null)} />}
        {notes.map((note) =>
          editing === note.id && !readOnly ? (
            <NoteEditor key={note.id} scope={scope} note={note} onDone={() => setEditing(null)} />
          ) : (
            <RightClick key={note.id} menu={() => noteMenu(note, () => setEditing(note.id), readOnly)}>
              <div className={cn(rowCls, "flex items-start gap-3 py-3")}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">{note.title}</span>
                  <span className="mt-0.5 block whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-soft">{note.body}</span>
                  <span className="mt-1 block text-[11.5px] text-ink-faint">
                    {authorName(snap, note.authorId)} · {fmtRel(note.updatedAt)}
                  </span>
                </span>
                {!readOnly && (
                  <>
                    <button title="Edit" onClick={() => setEditing(note.id)} className={iconBtnCls}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button title="Delete" onClick={() => backend.removeNote(note.id)} className={iconBtnCls}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </RightClick>
          ),
        )}
        {notes.length === 0 && editing !== "new" && <Empty>Nothing written down yet.</Empty>}
      </Panel>
    </Wrap>
  );
}
