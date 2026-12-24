import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { Bot } from "@agentic-ops/shared";
import { letPaste } from "../../lib/screenPaste";
import { BACKEND_MODE } from "../../state/backend";
import { btnCls } from "../common/ui";
import { FakeScreen } from "./FakeScreen";

type Mode = "watch" | "drive";

/** The server decides what each mode may do. The viewer's own settings only hide what would not work. */
function viewerUrl(botId: string, mode: Mode) {
  const query = new URLSearchParams({
    path: `api/screens/${botId}/live?mode=${mode}`,
    autoconnect: "1",
    reconnect: "1",
    resize: "scale",
    view_only: mode === "watch" ? "1" : "0",
    clipboard_up: mode === "drive" ? "1" : "0",
    clipboard_down: "0",
    clipboard_seamless: "0",
    idle_disconnect: "0",
  });
  return `/api/screens/viewer/index.html?${query}`;
}

async function startComputer(botId: string) {
  const response = await fetch(`/api/screens/${botId}`, { method: "POST" }).catch(() => null);
  if (!response) throw new Error("Could not reach the server.");
  if (response.ok) return;
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  throw new Error(body?.error ?? "The computer did not start.");
}

function LiveScreen({ bot, mode }: { bot: Bot; mode: Mode }) {
  const [state, setState] = useState<"starting" | "ready" | { error: string }>("starting");
  const start = useCallback(() => {
    let current = true;
    setState("starting");
    startComputer(bot.id).then(
      () => current && setState("ready"),
      (error: Error) => current && setState({ error: error.message }),
    );
    return () => {
      current = false;
    };
  }, [bot.id]);
  useEffect(start, [start]);

  if (state === "ready") {
    return (
      <iframe
        title={`${bot.name}'s screen`}
        src={viewerUrl(bot.id, mode)}
        onLoad={mode === "drive" ? (event) => letPaste(event.currentTarget) : undefined}
        className={
          mode === "drive"
            ? "h-full w-full rounded-xl border border-line bg-black"
            : "pointer-events-none aspect-[16/10] w-full rounded-xl border border-line bg-black"
        }
      />
    );
  }
  return (
    <div className="grid h-full place-items-center text-center text-[12.5px] text-ink-soft">
      {state === "starting" ? (
        <span className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> Starting the computer
        </span>
      ) : (
        <div className="space-y-3 px-4">
          <p>{state.error}</p>
          <button onClick={start} className={btnCls}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

export function Screen({ bot, mode }: { bot: Bot; mode: Mode }) {
  if (BACKEND_MODE === "mock") return <FakeScreen bot={bot} big={mode === "drive"} />;
  return <LiveScreen bot={bot} mode={mode} />;
}
