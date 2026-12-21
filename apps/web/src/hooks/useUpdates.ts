import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { UpdateStatus } from "@agentic-ops/shared";
import { desktop } from "../lib/desktop";
import { BACKEND_MODE } from "../state/backend";
import { useSnapshot } from "./useSnapshot";

const HOUR_MS = 3_600_000;
/** The version whose pages are open. The server's own may move on. */
let opened: string | null = null;

const refetchInterval = ({ state: { data } }: { state: { data?: UpdateStatus } }) => (data?.state === "installing" ? 2500 : HOUR_MS);

/** Whether there are new versions of the server and of the desktop app. */
export function useUpdates() {
  const client = useQueryClient();
  const snap = useSnapshot();
  const server = useQuery({
    queryKey: ["updates", "server"],
    enabled: BACKEND_MODE === "remote",
    staleTime: 60_000,
    refetchInterval,
    queryFn: async () => {
      const reply = await fetch("/api/updates");
      if (!reply.ok) throw new Error("No answer");
      const status = (await reply.json()) as UpdateStatus;
      opened ??= status.current;
      return status;
    },
  }).data;
  const app = useQuery({ queryKey: ["updates", "app"], enabled: Boolean(desktop?.updates), staleTime: 60_000, refetchInterval, queryFn: () => desktop!.updates!() }).data;
  return {
    server: server && { ...server, auto: snap?.workspace.autoUpdate ?? server.auto },
    app: app?.canInstall ? app : undefined,
    /** The server was updated since this page was opened. */
    outdated: server !== undefined && server.current !== opened,
    refresh: () => client.invalidateQueries({ queryKey: ["updates"] }),
  };
}
