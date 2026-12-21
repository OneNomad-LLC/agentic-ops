import type { Message } from "@agentic-ops/shared";
import { ends, nid, nowIso, short, type Ops } from "../ops";
import type { BotTool, ToolView } from "./tools/tool";
import type { TurnEvents } from "./turn";

const FLUSH_MS = 80;
const MAX_SHOWN = 4000;

type TextMessage = Extract<Message, { kind: "text" }>;
type ToolMessage = Extract<Message, { kind: "tool" }>;

function viewOf(tools: BotTool[], fullName: string, input: unknown): ToolView {
  if (fullName === "WebSearch") return { name: "web_search", summary: `Searched the web for "${short(String((input as { query?: string }).query ?? ""), 80)}"` };
  const name = fullName.replace(/^mcp__ops__/, "");
  try {
    const view = tools.find((tool) => tool.name === name)?.view(input as never);
    if (view) return view;
  } catch {
    // A call with bad input still gets shown. Its result says what was wrong.
  }
  return { name, summary: name.replaceAll("_", " ") };
}

/** Writes a turn into the bot's conversation as it happens. */
export function transcribe(ops: Ops, botId: string, tools: BotTool[]): Omit<TurnEvents, "usage" | "compacted"> & { close(): void } {
  const calls = new Map<string, ToolMessage>();
  let message: TextMessage | null = null;
  let buffer = "";
  let timer: NodeJS.Timeout | undefined;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (message && buffer) ops.emit({ type: "text_delta", messageId: message.id, text: buffer });
    buffer = "";
  };
  const open = () => {
    if (message) return message;
    message = { id: nid("m"), kind: "text", threadId: botId, author: "bot", botId, text: "", createdAt: nowIso(), streaming: true };
    ops.post(message);
    ops.setState(botId, "working", "Writing a reply");
    return message;
  };

  return {
    started() {},
    thinking: () => ops.setState(botId, "thinking", "Thinking"),
    textDelta(text) {
      open();
      buffer += text;
      timer ??= setTimeout(flush, FLUSH_MS);
    },
    text(full, model) {
      const done = open();
      clearTimeout(timer);
      timer = undefined;
      buffer = "";
      ops.post({ ...done, text: full, streaming: false, model });
      message = null;
    },
    toolCall(id, name, input) {
      const { input: shown, ...view } = viewOf(tools, name, input);
      const call: ToolMessage = {
        id: nid("m"),
        kind: "tool",
        threadId: botId,
        botId,
        createdAt: nowIso(),
        call: { ...view, status: "running", input: shown ? short(shown, MAX_SHOWN) : null, output: null },
      };
      calls.set(id, call);
      ops.post(call);
      ops.setState(botId, "working", view.summary);
    },
    toolResult(id, output, failed) {
      const message = calls.get(id);
      if (!message) return;
      calls.delete(id);
      ops.post({ ...message, call: { ...message.call, status: failed ? "error" : "done", output: ends(output, MAX_SHOWN) || null } });
    },
    close: flush,
  };
}
