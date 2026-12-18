import type { Agent, AgentState } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";

const MOUTH_PATHS: Record<AgentState, string> = {
  idle: "M18.5 31.5 Q24 34.5 29.5 31.5",
  thinking: "M21 32 L27 32",
  working: "M19.5 32 L28.5 32",
  waiting: "M18.5 32 Q21 30 24 32 Q27 34 29.5 32",
  blocked: "M18.5 33.5 Q24 30 29.5 33.5",
  done: "M17.5 30.5 Q24 37 30.5 30.5",
};

const RING_COLORS: Partial<Record<AgentState, string>> = {
  waiting: "#7c3aed",
  blocked: "#e11d48",
  working: "#2563eb",
  done: "#059669",
};

interface AgentAvatarProps {
  agent: Pick<Agent, "color" | "shape"> & { state?: AgentState };
  size?: number;
  className?: string;
}

export function AgentAvatar({ agent, size = 32, className }: AgentAvatarProps) {
  const state = agent.state ?? "idle";
  const ringColor = RING_COLORS[state];
  const pulsing = state === "waiting" || state === "blocked";

  return (
    <span className={cn("relative inline-block shrink-0", className)} style={{ width: size, height: size }}>
      {ringColor && (
        <span
          className={cn("pointer-events-none absolute -inset-[3px] rounded-full border-2", pulsing && "ring-pulse")}
          style={{ borderColor: ringColor, opacity: pulsing ? undefined : 0.5 }}
        />
      )}
      <svg viewBox="0 0 48 48" width={size} height={size} className={cn("av", `av-${state}`)} aria-hidden>
        {agent.shape === "circle" && <circle cx="24" cy="24" r="22" fill={agent.color} />}
        {agent.shape === "squircle" && <rect x="3" y="3" width="42" height="42" rx="13" fill={agent.color} />}
        {agent.shape === "hex" && <polygon points="24,2 43,13 43,35 24,46 5,35 5,13" fill={agent.color} />}
        <g className="eyes">
          <ellipse cx="16.5" cy="21" rx="4.6" ry="5.4" fill="#ffffff" />
          <ellipse cx="31.5" cy="21" rx="4.6" ry="5.4" fill="#ffffff" />
          <circle className="pupil" cx="16.5" cy="21.5" r="2.3" fill="#26262e" />
          <circle className="pupil" cx="31.5" cy="21.5" r="2.3" fill="#26262e" />
        </g>
        <path d={MOUTH_PATHS[state]} stroke="#26262e" strokeWidth="2.2" strokeLinecap="round" fill="none" />
      </svg>
    </span>
  );
}

export function MiniAvatar({ color, shape, size = 18 }: { color: string; shape: "circle" | "squircle" | "hex"; size?: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden className="shrink-0">
      {shape === "circle" && <circle cx="24" cy="24" r="22" fill={color} />}
      {shape === "squircle" && <rect x="3" y="3" width="42" height="42" rx="13" fill={color} />}
      {shape === "hex" && <polygon points="24,2 43,13 43,35 24,46 5,35 5,13" fill={color} />}
      <circle cx="17" cy="21" r="3" fill="#fff" />
      <circle cx="31" cy="21" r="3" fill="#fff" />
    </svg>
  );
}