import * as Dialog from "@radix-ui/react-dialog";
import { useSnapshot } from "../../hooks/useSnapshot";
import { useUi } from "../../state/ui";
import { AgentAvatar } from "../avatar/AgentAvatar";
import { FakeScreen } from "./FakeScreen";

export function TakeoverModal() {
  const snap = useSnapshot();
  const agentId = useUi((s) => s.takeoverAgentId);
  const setTakeoverAgentId = useUi((s) => s.setTakeoverAgentId);

  const agent = snap?.agents.find((a) => a.id === agentId);
  if (!agent) return null;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && setTakeoverAgentId(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed inset-4 z-50 flex flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl outline-none">
          <div className="flex items-center gap-2.5 border-b border-line px-5 py-3">
            <AgentAvatar agent={agent} size={28} />
            <Dialog.Title className="text-[14px] font-semibold">{agent.name}'s computer</Dialog.Title>
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">
              You're in control
            </span>
            <span className="text-[12px] text-ink-soft">
              {agent.currentAction ?? "Input is locked while you drive."}
            </span>
            <Dialog.Close className="ml-auto rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-medium text-ink-soft hover:bg-canvas hover:text-ink">
              Hand back
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 p-4">
            <FakeScreen agent={agent} big />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}