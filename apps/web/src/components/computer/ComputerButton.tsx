import { Monitor } from "lucide-react";
import { cn } from "../../lib/cn";
import { useUi } from "../../state/ui";

/** Opens or closes the panel showing this bot's screen. */
export function ComputerButton({ botId }: { botId: string }) {
  const open = useUi((s) => s.computerBotId === botId);
  const setComputerBotId = useUi((s) => s.setComputerBotId);
  return (
    <button
      title={open ? "Close the computer" : "Open the computer"}
      aria-pressed={open}
      onClick={() => setComputerBotId(open ? null : botId)}
      className={cn("rounded-lg p-1.5 hover:bg-hover hover:text-ink", open ? "bg-hover text-ink" : "text-ink-soft")}
    >
      <Monitor className="h-4 w-4" />
    </button>
  );
}
