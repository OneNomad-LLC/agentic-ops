import { useCallback, useEffect, useState } from "react";
import type { AiProvider, Machine } from "@agentic-ops/shared";
import { ErrorText, Form } from "../../auth/fields";
import { useAction } from "../../auth/useAction";
import { desktop, type Desktop } from "../../lib/desktop";
import { send } from "../../lib/server";
import { Modal } from "../common/Modal";
import { btnCls, btnPrimaryCls, inputCls, Panel, SectionTitle } from "../common/ui";

type Here = Awaited<ReturnType<NonNullable<Desktop["findModels"]>>>;
type Found = Here["found"][number];

/** Picks which models of one program bots may use. */
function PickForm({ here, found, before, onDone }: { here: Here; found: Found; before?: AiProvider; onDone: () => void }) {
  const [name, setName] = useState(before?.label ?? found.name);
  const [picked, setPicked] = useState(() => before?.models.filter((model) => found.models.includes(model)) ?? (found.models.length === 1 ? found.models : []));
  const { busy, error, run } = useAction();
  async function connect() {
    const { machine, error } = await desktop!.shareModel(found.port);
    if (!machine) return { error: { message: error ?? "You did not allow it, so nothing was connected." } };
    return send("/api/models", { kind: "server", fields: { name, url: `http://localhost:${found.port}`, models: picked.join(","), machine } });
  }
  return (
    <Form onSubmit={() => void run(connect, onDone)} className="space-y-3 p-5">
      <p className="text-[12.5px] leading-relaxed text-ink-soft">
        Bots can use these while {here.name} is on and this app is open. Each one is tried first, which can take a few minutes for a big model. It needs to be good at using tools.
      </p>
      <label className="block text-[12px] text-ink-soft">
        <span className="mb-1 block">Name</span>
        <input className={inputCls} required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <fieldset className="text-[12px] text-ink-soft">
        <legend className="mb-1">Models</legend>
        <div className="max-h-60 overflow-y-auto rounded-lg border border-line">
          {found.models.map((model) => (
            <label key={model} className="flex items-center gap-2.5 border-b border-line px-3 py-2 last:border-b-0 hover:bg-hover">
              <input
                type="checkbox"
                className="accent-accent"
                checked={picked.includes(model)}
                onChange={(e) => setPicked((now) => (e.target.checked ? [...now, model] : now.filter((entry) => entry !== model)))}
              />
              <span className="min-w-0 truncate font-mono text-[12px] text-ink">{model}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <ErrorText>{error}</ErrorText>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className={btnCls}>
          Cancel
        </button>
        <button type="submit" disabled={busy || picked.length === 0} className={btnPrimaryCls}>
          {busy ? "Trying them" : "Connect"}
        </button>
      </div>
    </Form>
  );
}

/** Model servers that the desktop app finds on the computer it runs on. */
export function LocalModels({ providers, machines }: { providers: AiProvider[]; machines: Machine[] }) {
  const [here, setHere] = useState<Here | null>(null);
  const [looking, setLooking] = useState(false);
  const [open, setOpen] = useState<Found | null>(null);
  const look = useCallback(async () => {
    setLooking(true);
    const answer = await desktop?.findModels?.().catch(() => null);
    if (answer) setHere(answer);
    setLooking(false);
  }, []);
  useEffect(() => void look(), [look]);
  if (!desktop?.findModels) return null;
  const name = machines.find(({ id }) => id === here?.machine)?.name ?? here?.name ?? "this computer";
  const connected = (found: Found) => providers.find(({ machine }) => machine?.id === here?.machine && machine?.port === found.port);
  return (
    <>
      <SectionTitle>Models on this computer</SectionTitle>
      <p className="mb-4 text-[12.5px] text-ink-soft">
        This is {name}. Ollama, LM Studio, llama.cpp, vLLM and Jan are found by themselves while they run. For one on another port, add your own model server below with its localhost address.
      </p>
      <Panel>
        {here?.found.map((found) => {
          const provider = connected(found);
          return (
            <div key={found.port} className="flex items-center gap-3 border-b border-line px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">
                  {found.name} <span className="font-normal text-ink-faint">· {found.models.length === 1 ? "1 model" : `${found.models.length} models`}</span>
                </span>
                <span className="block truncate font-mono text-[11.5px] text-ink-faint">{found.models.join(", ")}</span>
              </span>
              <button onClick={() => setOpen(found)} className={provider ? btnCls : btnPrimaryCls}>
                {provider ? "Change models" : "Connect"}
              </button>
            </div>
          );
        })}
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1 text-[12px] text-ink-faint">
            {looking ? "Looking" : here?.found.length ? "Missing one? Start it, then look again." : "None is running. Start one, then look again."}
          </span>
          <button disabled={looking} onClick={() => void look()} className={btnCls}>
            Look again
          </button>
        </div>
      </Panel>
      <Modal open={open !== null} onOpenChange={(on) => !on && setOpen(null)} title={open?.name ?? ""} className="z-[60]">
        {open && here && <PickForm here={{ ...here, name }} found={open} before={connected(open)} onDone={() => setOpen(null)} />}
      </Modal>
    </>
  );
}
