import { Maximize2, X } from "lucide-react";
import { useSnapshot } from "../../hooks/useSnapshot";
import { useUi } from "../../state/ui";
import { BotTile } from "../common/BotTile";
import { StateDot } from "../common/StateBadge";
import { Screen } from "./Screen";

export function ComputerPanel() {
  const snap = useSnapshot();
  const botId = useUi((s) => s.computerBotId);
  const setComputerBotId = useUi((s) => s.setComputerBotId);
  const setTakeoverBotId = useUi((s) => s.setTakeoverBotId);

  const takeoverBotId = useUi((s) => s.takeoverBotId);

  const bot = snap?.bots.find((a) => a.id === botId);
  if (!bot) return null;

  return (
    <aside className="flex w-[340px] shrink-0 flex-col border-l border-line bg-panel">
      <div className="flex items-center gap-2.5 border-b border-line px-4 py-2.5">
        <BotTile bot={bot} size={26} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{bot.name}'s computer</span>
        <StateDot state={bot.state} />
        <button
          title="Take over"
          onClick={() => setTakeoverBotId(bot.id)}
          className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
        <button
          title="Close"
          onClick={() => setComputerBotId(null)}
          className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 p-3">
        {takeoverBotId === bot.id ? (
          <div className="grid h-full place-items-center text-[12.5px] text-ink-faint">You have the screen.</div>
        ) : (
          <Screen key={bot.id} bot={bot} mode="watch" />
        )}
      </div>
      <div className="border-t border-line px-4 py-2.5 text-[12px] text-ink-soft">
        {bot.currentAction ?? "Idle."}
      </div>
    </aside>
  );
}