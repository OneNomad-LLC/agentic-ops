import type { Bot } from "@agentic-ops/shared";
import type { Ops } from "./ops";
import type { Runtime } from "./types";

export const OFFLINE = "Computer offline";
const LABELS = ["Paused", "Stopped", "Archived", OFFLINE];

/** Halts bots where they are and lets them carry on later, for a pause, stop everything or a machine that is offline. */
export function createFreezer({ botById, setState, settleThread, holdReason }: Ops, runtime: Runtime) {
  return {
    freeze(bots: Bot[], label: string) {
      runtime.freeze(bots.map((bot) => bot.id));
      for (const { id } of bots) {
        const bot = botById(id);
        if (!bot || (bot.state !== "thinking" && bot.state !== "working")) continue;
        settleThread(id);
        setState(id, "idle", label);
      }
    },
    thaw(bots: Bot[]) {
      const free = bots.flatMap(({ id }) => {
        const bot = botById(id);
        return bot && !holdReason(bot) ? [bot] : [];
      });
      for (const bot of free) {
        if (bot.state === "idle" && LABELS.includes(bot.currentAction ?? "")) setState(bot.id, "idle", null);
      }
      runtime.thaw();
    },
  };
}
