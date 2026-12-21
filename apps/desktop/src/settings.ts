import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Folder, Folders } from "./machine";

interface Saved {
  machineId: string;
  server: string | null;
  /** Kept per server, because a project means nothing to another one. */
  folders: Record<string, Folder[]>;
  modelPorts: Record<string, number[]>;
}

/** What this app remembers, in one small file that holds no secret. */
export function openSettings(file: string) {
  let saved: Saved = { machineId: `mc_${randomUUID().replaceAll("-", "").slice(0, 16)}`, server: null, folders: {}, modelPorts: {} };
  try {
    saved = { ...saved, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>) };
  } catch {
    // The first start.
  }
  function save(patch: Partial<Saved>) {
    saved = { ...saved, ...patch };
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.new`, JSON.stringify(saved, null, 2), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  }
  save({});
  return {
    get machineId() {
      return saved.machineId;
    },
    get server() {
      return saved.server;
    },
    setServer: (server: string | null) => save({ server }),
    portsOf: (server: string) => saved.modelPorts[server] ?? [],
    sharePort: (server: string, port: number) => save({ modelPorts: { ...saved.modelPorts, [server]: [...new Set([...(saved.modelPorts[server] ?? []), port])] } }),
    foldersOf(server: string): Folders {
      const all = () => saved.folders[server] ?? [];
      return {
        all,
        set(projectId, folder) {
          const rest = all().filter((entry) => entry.projectId !== projectId);
          save({ folders: { ...saved.folders, [server]: folder ? [...rest, { projectId, folder }] : rest } });
        },
      };
    },
  };
}
