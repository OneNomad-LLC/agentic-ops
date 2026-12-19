import {
  applyEvents,
  CALL_METHODS,
  SOCKET_PATH,
  type CallMethod,
  type ClientFrame,
  type Created,
  type OpsBackend,
  type OpsEvent,
  type ServerFrame,
  type Snapshot,
} from "@agentic-ops/shared";

export interface RemoteBackend extends OpsBackend {
  /** Opens the socket. Resolves once the first snapshot has arrived. */
  connect(): Promise<void>;
  /** Called with a whole new snapshot after a reconnect. */
  onReset(listener: (snapshot: Snapshot) => void): () => void;
  onStatus(listener: (status: ConnectionStatus) => void): () => void;
}

export type ConnectionStatus = "connecting" | "open" | "reconnecting";

const PREFIX: Partial<Record<CallMethod, string>> = { createProject: "p", startChat: "c", createAgent: "b" };
const MAX_BACKOFF_MS = 10_000;

/** True when the session is still valid, or when the server can't be reached to say otherwise. */
async function signedIn(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/get-session", { credentials: "include" });
    if (!response.ok) return true;
    return (await response.json()) !== null;
  } catch {
    return true;
  }
}

const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

export function createRemoteBackend(): RemoteBackend {
  let snap: Snapshot | null = null;
  let socket: WebSocket | null = null;
  let nextCall = 1;
  let backoff = 500;
  let connecting: Promise<void> | null = null;
  const outbox: ClientFrame[] = [];
  const listeners = new Set<(events: OpsEvent[]) => void>();
  const resetListeners = new Set<(snapshot: Snapshot) => void>();
  const statusListeners = new Set<(status: ConnectionStatus) => void>();

  const setStatus = (status: ConnectionStatus) => statusListeners.forEach((l) => l(status));

  function send(frame: ClientFrame) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
    else outbox.push(frame);
  }

  function call(method: CallMethod, args: unknown[]) {
    send({ type: "call", id: nextCall++, method, args });
  }

  function open(onFirstHello: () => void, onRefused: () => void) {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}${SOCKET_PATH}`);
    socket = ws;
    let greeted = false;

    ws.onmessage = (message) => {
      const frame = JSON.parse(String(message.data)) as ServerFrame;
      if (frame.type === "hello") {
        const first = snap === null;
        snap = frame.snapshot;
        greeted = true;
        backoff = 500;
        setStatus("open");
        for (const queued of outbox.splice(0)) ws.send(JSON.stringify(queued));
        if (first) onFirstHello();
        else resetListeners.forEach((l) => l(frame.snapshot));
      } else if (frame.type === "events") {
        if (!snap) return;
        snap = applyEvents(snap, frame.events);
        listeners.forEach((l) => l(frame.events));
      } else if (frame.type === "result" && !frame.ok) {
        console.warn("Server refused a call:", frame.error);
      }
    };

    ws.onclose = async () => {
      if (socket !== ws) return;
      if (snap === null) return onRefused();
      setStatus("reconnecting");
      // A socket refused before its hello is either a server that is down or a session that ended.
      if (!greeted && !(await signedIn())) return location.reload();
      setTimeout(() => open(onFirstHello, onRefused), backoff);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    };
  }

  const methods = Object.fromEntries(
    CALL_METHODS.map((method) => [
      method,
      (...args: unknown[]) => {
        const prefix = PREFIX[method];
        if (prefix) {
          const input = { ...(args[0] as object), id: newId(prefix) };
          call(method, [input]);
          return { id: input.id } satisfies Created;
        }
        call(method, args);
        return undefined;
      },
    ]),
  ) as unknown as Omit<OpsBackend, "snapshot" | "subscribe">;

  return {
    ...methods,
    snapshot() {
      if (!snap) throw new Error("The snapshot is read before the server sent one.");
      return snap;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect() {
      connecting ??= new Promise<void>((resolve, reject) => {
        setStatus("connecting");
        open(resolve, () => {
          connecting = null;
          reject(new Error("The server refused the connection. Sign in again."));
        });
      });
      return connecting;
    },
    onReset(listener) {
      resetListeners.add(listener);
      return () => resetListeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
  };
}
