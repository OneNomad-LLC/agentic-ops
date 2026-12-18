import { Maximize2, X } from "lucide-react";
import { useSnapshot } from "../../hooks/useSnapshot";
import { useUi } from "../../state/ui";
import { AgentAvatar } from "../avatar/AgentAvatar";
import { StateDot } from "../common/StateBadge";
import { FakeScreen } from "./FakeScreen";

export function ComputerPanel() {
  const snap = useSnapshot();
  const agentId = useUi((s) => s.computerAgentId);
  const setComputerAgentId = useUi((s) => s.setComputerAgentId);
  const setTakeoverAgentId = useUi((s) => s.setTakeoverAgentId);

  const agent = snap?.agents.find((a) => a.id === agentId);
  if (!agent) return null;

  return (
    <aside className="flex w-[340px] shrink-0 flex-col border-l border-line bg-panel">
      <div className="flex items-center gap-2.5 border-b border-line px-4 py-2.5">
        <AgentAvatar agent={agent} size={26} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{agent.name}'s computer</span>
        <StateDot state={agent.state} />
        <button
          title="Take over"
          onClick={() => setTakeoverAgentId(agent.id)}
          className="rounded-lg p-1.5 text-ink-soft hover:bg-canvas hover:text-ink"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
        <button
          title="Close"
          onClick={() => setComputerAgentId(null)}
          className="rounded-lg p-1.5 text-ink-soft hover:bg-canvas hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 p-3">
        <FakeScreen agent={agent} />
      </div>
      <div className="border-t border-line px-4 py-2.5 text-[12px] text-ink-soft">
        {agent.currentAction ?? "Idle. Open a chat and give it work."}
      </div>
    </aside>
  );
}