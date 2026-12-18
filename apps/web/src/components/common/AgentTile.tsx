import type { Agent, AgentState } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { AGENT_ICONS } from "../../lib/icons";
import { STATE_META, tint } from "../../lib/states";

interface AgentTileProps {
  agent: Pick<Agent, "color" | "icon"> & { state?: AgentState };
  size?: number;
  /** Show the state as a dot on the corner. */
  dot?: boolean;
  className?: string;
}

/** A bot shown as a plain icon tile in its colour. */
export function AgentTile({ agent, size = 28, dot = false, className }: AgentTileProps) {
  const Icon = AGENT_ICONS[agent.icon];
  const state = agent.state ?? "idle";
  return (
    <span
      className={cn("tint relative grid shrink-0 place-items-center", className)}
      style={{ ...tint(agent.color), width: size, height: size, borderRadius: Math.round(size * 0.28) }}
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
