import { randomUUID } from "node:crypto";
import type { Runtime, Store } from "./types";

export function createNullRuntime(store: Store): Runtime {
  return {
    deliver(botId) {
      store.emit({
        type: "message_upsert",
        message: {
          id: `m_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
          kind: "event",
          threadId: botId,
          text: "No bot runtime is connected yet. This arrives in the next part of Phase 1.",
          tone: "muted",
          createdAt: new Date().toISOString(),
        },
      });
    },
    stop() {},
    freeze() {},
    thaw() {},
  };
}
