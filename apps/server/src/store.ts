import { applyEvents, type OpsEvent, type Snapshot } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import type { Store } from "./types";

const CHECKPOINT_EVERY = 500;
const CHECKPOINTS_KEPT = 3;

type Row = { seq: number; body: string };
type Listener = Parameters<Store["subscribe"]>[0];

export function openStore(db: Database, initial: () => Snapshot): Store {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS checkpoints (seq INTEGER PRIMARY KEY, body TEXT NOT NULL);
  `);
  const insertEvent = db.prepare("INSERT INTO events (seq, at, body) VALUES (?, ?, ?)");
  const insertCheckpoint = db.prepare("INSERT OR REPLACE INTO checkpoints (seq, body) VALUES (?, ?)");
  const pruneCheckpoints = db.prepare(
    "DELETE FROM checkpoints WHERE seq NOT IN (SELECT seq FROM checkpoints ORDER BY seq DESC LIMIT ?)",
  );
  /** Events older than every checkpoint are already in all of them. */
  const pruneEvents = db.prepare("DELETE FROM events WHERE seq <= (SELECT MIN(seq) FROM checkpoints)");

  let snapshot: Snapshot;
  let seq = 0;
  let checkpointSeq = 0;

  const writeCheckpoint = db.transaction(() => {
    insertCheckpoint.run(seq, JSON.stringify(snapshot));
    pruneCheckpoints.run(CHECKPOINTS_KEPT);
    pruneEvents.run();
    checkpointSeq = seq;
  });

  const insertEvents = db.transaction((events: OpsEvent[]) => {
    const at = new Date().toISOString();
    events.forEach((event, i) => insertEvent.run(seq + i + 1, at, JSON.stringify(event)));
  });

  /** Fills in what has been added to the snapshot since it was saved. */
  function upgrade(saved: Snapshot): Snapshot {
    const fresh = initial();
    return { ...fresh, ...saved, workspace: { ...fresh.workspace, ...saved.workspace }, templates: saved.templates.length ? saved.templates : fresh.templates };
  }

  function load() {
    const checkpoint = db.prepare("SELECT seq, body FROM checkpoints ORDER BY seq DESC LIMIT 1").get() as Row | undefined;
    snapshot = checkpoint ? upgrade(JSON.parse(checkpoint.body) as Snapshot) : initial();
    seq = checkpointSeq = checkpoint?.seq ?? 0;
    if (!checkpoint) writeCheckpoint();
    const later = db.prepare("SELECT seq, body FROM events WHERE seq > ? ORDER BY seq").all(seq) as Row[];
    snapshot = applyEvents(snapshot, later.map((row) => JSON.parse(row.body) as OpsEvent));
    seq = later.at(-1)?.seq ?? seq;
  }

  const listeners = new Set<Listener>();
  const pending: { events: OpsEvent[]; seq: number }[] = [];
  let notifying = false;

  // A listener may emit again; queueing keeps every listener seeing batches in order.
  function notify(events: OpsEvent[], lastSeq: number) {
    pending.push({ events, seq: lastSeq });
    if (notifying) return;
    notifying = true;
    for (let batch = pending.shift(); batch; batch = pending.shift()) {
      for (const listener of listeners) {
        try {
          listener(batch.events, batch.seq);
        } catch (error) {
          console.error("Store listener failed", error);
        }
      }
    }
    notifying = false;
  }

  load();
  let closed = false;

  return {
    snapshot: () => snapshot,
    seq: () => seq,
    emit(...events) {
      if (closed || events.length === 0) return;
      const next = applyEvents(snapshot, events);
      insertEvents(events);
      snapshot = next;
      seq += events.length;
      if (seq - checkpointSeq >= CHECKPOINT_EVERY) writeCheckpoint();
      notify(events, seq);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close() {
      if (closed) return;
      writeCheckpoint();
      closed = true;
    },
  };
}
