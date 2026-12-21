import { useState } from "react";
import { backend } from "../../state/backend";
import { useUi, type Question } from "../../state/ui";
import { cn } from "../../lib/cn";
import { Modal } from "./Modal";
import { btnCls, btnPrimaryCls, inputCls } from "./ui";

function NameForm({ label, start, save, onSave, onDone }: { label: string; start: string; save: string; onSave: (name: string) => void; onDone: () => void }) {
  const [name, setName] = useState(start);
  return (
    <form
      className="space-y-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave(name.trim());
        onDone();
      }}
    >
      <label className="block text-[12px] font-medium text-ink-soft">
        {label}
        <input autoFocus onFocus={(e) => e.target.select()} value={name} onChange={(e) => setName(e.target.value)} className={cn(inputCls, "mt-1.5 font-normal")} />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button type="submit" disabled={!name.trim()} className={btnPrimaryCls}>
          {save}
        </button>
      </div>
    </form>
  );
}

function titleOf(question: Question | null): string {
  if (question?.kind === "delete") return `Delete ${question.name}?`;
  return question?.kind === "template" ? "Save as template" : "Rename";
}

/** The one small question a menu can ask before it does something. */
export function Ask() {
  const question = useUi((s) => s.question);
  const ask = useUi((s) => s.ask);
  const done = () => ask(null);
  return (
    <Modal open={question !== null} onOpenChange={(open) => !open && done()} title={titleOf(question)} className="z-[60]">
      {question?.kind === "rename" && <NameForm label="Name" start={question.name} save="Save" onSave={question.save} onDone={done} />}
      {question?.kind === "template" && (
        <NameForm
          label="Template name"
          start={question.agent.title || question.agent.name}
          save="Save template"
          onSave={(name) => backend.saveAgentAsTemplate(question.agent.id, name)}
          onDone={done}
        />
      )}
      {question?.kind === "delete" && (
        <div className="space-y-4 px-5 py-4">
          <p className="text-[13px] text-ink-soft">{question.loses} This cannot be undone.</p>
          <div className="flex justify-end gap-2">
            <button onClick={done} className={btnCls}>
              Keep it
            </button>
            <button
              onClick={() => {
                done();
                question.run();
              }}
              className="rounded-lg bg-bad-bg px-3 py-1.5 text-[12.5px] font-medium text-bad-ink hover:brightness-95"
            >
              Delete for good
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
