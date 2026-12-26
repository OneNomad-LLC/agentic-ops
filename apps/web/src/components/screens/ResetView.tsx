import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2 } from "lucide-react";
import { RESET_WORD } from "@agentic-ops/shared";
import { ErrorText, Field, Form } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { send } from "../../lib/server";
import { BACKEND_MODE } from "../../state/backend";
import { useUi } from "../../state/ui";
import { Modal } from "../common/Modal";
import { btnCls, Panel, SectionTitle } from "../common/ui";

const dangerCls = "rounded-lg bg-bad-bg px-3 py-1.5 text-[12.5px] font-medium text-bad-ink hover:brightness-95 disabled:opacity-40";
const GONE = ["Projects, agents, chats, memory and their files on the server", "Connections, AI sign-ins, rules, routines and history", "Your account, passkeys and settings"];
const KEPT = ["Backups you made", "Linked folders on your computers", "What bots already sent or pushed to other services"];

/** Opens the new, empty app once it runs. It goes on by itself, because this page may be gone by then. */
async function openWhenEmpty() {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const setup = await fetch("/api/setup").then((reply) => (reply.ok ? (reply.json() as Promise<{ needsOwner: boolean }>) : null)).catch(() => null);
    if (setup?.needsOwner) return window.location.assign("/");
  }
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <Panel>
        {items.map((item) => (
          <div key={item} className="border-b border-line px-4 py-2.5 text-[13px] last:border-b-0">
            {item}
          </div>
        ))}
      </Panel>
    </>
  );
}

export function ResetView() {
  const setTab = useUi((s) => s.setSettingsTab);
  const [asking, setAsking] = useState(false);
  const [word, setWord] = useState("");
  const [going, setGoing] = useState<{ restarts: boolean } | null>(null);
  const { busy, error, run } = useAction();
  const reset = () =>
    void run(
      () => send<{ restarts: boolean }>("/api/reset", { confirm: word }),
      ({ data }) => {
        setGoing(data ?? { restarts: true });
        void openWhenEmpty();
      },
    );
  const stay = (event: Event) => event.preventDefault();

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-2xl">
        <List title="Deleted" items={GONE} />
        <List title="Kept" items={KEPT} />
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={() => setTab("backups")} className={btnCls}>
            Back up first
          </button>
          <button disabled={BACKEND_MODE === "mock"} onClick={() => (setWord(""), setAsking(true))} className={dangerCls}>
            Reset everything
          </button>
        </div>
      </div>
      <Modal open={asking && !going} onOpenChange={(open) => !open && !busy && setAsking(false)} title="Reset everything?" className="z-[60]">
        <Form onSubmit={reset} className="space-y-4 p-5">
          <p className="text-[13px] text-ink-soft">This cannot be undone. All work stops, and you create a new account in this browser.</p>
          <Field label={`Type ${RESET_WORD} to confirm`} value={word} onChange={(e) => setWord(e.target.value)} autoFocus autoComplete="off" />
          <ErrorText>{error}</ErrorText>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setAsking(false)} className={btnCls}>
              Cancel
            </button>
            <button type="submit" disabled={busy || word !== RESET_WORD} className={dangerCls}>
              {busy ? "Resetting" : "Reset everything"}
            </button>
          </div>
        </Form>
      </Modal>
      <Dialog.Root open={going !== null}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[90] bg-canvas/80 backdrop-blur-md" />
          <Dialog.Content
            onEscapeKeyDown={stay}
            onPointerDownOutside={stay}
            onInteractOutside={stay}
            className="fixed left-1/2 top-1/2 z-[100] w-[min(440px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-panel p-7 shadow-2xl outline-none"
          >
            <Loader2 aria-hidden className="h-5 w-5 animate-spin text-ink-faint" />
            <Dialog.Title className="mt-4 text-[17px] font-semibold">Resetting</Dialog.Title>
            <Dialog.Description className="mt-1 text-[13px] text-ink-soft">{going?.restarts === false ? "Start the server again to finish." : "Reopens when done."}</Dialog.Description>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
