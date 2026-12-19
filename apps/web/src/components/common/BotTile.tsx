import type { Bot, BotState } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { BOT_ICONS } from "../../lib/icons";
import { STATE_META, tint } from "../../lib/states";

interface BotTileProps {
  bot: Pick<Bot, "color" | "icon"> & { state?: BotState };
  size?: number;
  /** Show the state as a dot on the corner. */
  dot?: boolean;
  className?: string;
}

/** A bot shown as a plain icon tile in its colour. */
export function BotTile({ bot, size = 28, dot = false, className }: BotTileProps) {
  const Icon = BOT_ICONS[bot.icon];
  const state = bot.state ?? "idle";
  return (
    <span
      className={cn("tint relative grid shrink-0 place-items-center", className)}
      style={{ ...tint(bot.color), width: size, height: size, borderRadius: Math.round(size * 0.28) }}
    >
      <Icon style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={2} />
      {dot && state !== "idle" && (
        <span
          title={STATE_META[state].label}
          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-panel"
          style={{ background: STATE_META[state].color }}
        />
      )}
    </span>
  );
}
