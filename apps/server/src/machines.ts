import { createLink, createRemoteDriver, SandboxError, type Link, type SandboxDriver, type Wire } from "@agentic-ops/sandbox";
import type { Project } from "@agentic-ops/shared";
import { z } from "zod";
import { createFreezer, OFFLINE } from "./freeze";
import type { Ops } from "./ops";
import { createRelays, type Relays } from "./relays";
import type { Runtime } from "./types";

const folder = z.object({ projectId: z.string().max(64), folder: z.string().max(4000) });
const hello = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), name: z.string().trim().min(1).max(80), folders: z.array(folder).max(500) });

interface Machine {
  id: string;
  name: string;
  link: Link;
}

export interface Machines {
  /** Runs sandboxes on the machine a project is linked to, or null for a project that lives on this server. */
  driverFor(project: Project | undefined): SandboxDriver | null;
  /** Marks every linked project offline, until its machine is heard from. */
  begin(runtime: Runtime): void;
  /** A desktop app has connected. Returns what hands in its messages, and what to call when it is gone. */
  attach(wire: Wire): Pick<Link, "receive" | "close">;
  unlink(projectId: string): void;
  /** Ways to model servers on these computers. */
  relays: Relays;
  nameOf(machineId: string): string | null;
}

/** The owner's own computers, connected through the desktop app, and the projects that work in a folder there. */
export function createMachines(ops: Ops): Machines {
  const online = new Map<string, Machine>();
  const drivers = new Map<string, SandboxDriver>();
  const { snap, emit, projectById } = ops;
  let freezer: ReturnType<typeof createFreezer>;
  let work: Runtime;

  const linkedTo = (machineId: string) => snap().projects.filter((project) => project.localMachine?.id === machineId);
  const botsOf = (projectId: string) => snap().bots.filter((bot) => bot.projectId === projectId && !bot.archivedAt);

  /** Halts the project's work, moves it, and lets it carry on in the new place. */
  function move(project: Project, to: Pick<Project, "localFolder" | "localMachine" | "localOffline">) {
    const elsewhere = project.localMachine?.id !== to.localMachine?.id || project.localFolder !== to.localFolder;
    if (elsewhere) freezer.freeze(botsOf(project.id), "Paused");
    emit({ type: "project_upsert", project: { ...project, ...to } });
    // The list of files is made again after the next turn.
    if (elsewhere) emit(...snap().files.filter((file) => file.projectId === project.id).map((file) => ({ type: "file_removed" as const, id: file.id })));
    if (to.localOffline) freezer.freeze(botsOf(project.id), OFFLINE);
    else freezer.thaw(botsOf(project.id));
  }

  function release(project: Project) {
    move(project, { localFolder: null, localMachine: null, localOffline: false });
    ops.record("project", "You", project.id, null, `Unlinked ${project.name} from ${project.localFolder ?? "its folder"}`);
  }

  function join({ id, name }: Machine, { projectId, folder: path }: z.infer<typeof folder>) {
    const project = projectById(projectId);
    if (!project || project.status === "archived") throw new SandboxError("That project is not there, or is archived.");
    move(project, { localFolder: path, localMachine: { id, name }, localOffline: false });
    ops.record("project", "You", projectId, null, `Linked ${project.name} to ${path} on ${name}`);
  }

  function goOffline(machine: Machine) {
    if (online.get(machine.id) !== machine) return;
    online.delete(machine.id);
    for (const project of linkedTo(machine.id)) move(project, { ...project, localOffline: true });
  }

  /** Two sides can disagree after one was offline. A link holds only if both still have it. */
  function greet(link: Link, given: unknown) {
    const { id, name, folders } = hello.parse(given);
    const before = online.get(id);
    const machine = { id, name, link };
    if (before) goOffline(before);
    before?.link.close(new SandboxError("This computer connected again."));
    online.set(id, machine);
    const has = new Map(folders.map((entry) => [entry.projectId, entry.folder]));
    for (const project of linkedTo(id)) {
      const place = has.get(project.id);
      if (place) move(project, { localFolder: place, localMachine: { id, name }, localOffline: false });
      else release(project);
    }
    // A model on this computer may be what some bots were waiting for.
    work.recheck();
    return { machine, forget: folders.map((entry) => entry.projectId).filter((projectId) => projectById(projectId)?.localMachine?.id !== id) };
  }

  return {
    relays: createRelays((machineId) => online.get(machineId)?.link ?? null),
    nameOf: (machineId) => online.get(machineId)?.name ?? null,

    driverFor(project) {
      if (!project?.localMachine) return null;
      const { id, name } = project.localMachine;
      const driver =
        drivers.get(id) ??
        createRemoteDriver(() => {
          const machine = online.get(id);
          if (!machine) throw new SandboxError(`${name} is offline.`);
          return machine.link;
        });
      drivers.set(id, driver);
      return driver;
    },

    begin(runtime) {
      work = runtime;
      freezer = createFreezer(ops, runtime);
      for (const project of snap().projects) {
        // Saved before projects could be linked.
        if (!project.localMachine && (project.localMachine === undefined || project.localFolder)) emit({ type: "project_upsert", project: { ...project, localMachine: null, localFolder: null, localOffline: false } });
        if (project.localMachine && !online.has(project.localMachine.id)) emit({ type: "project_upsert", project: { ...project, localOffline: true } });
      }
    },

    attach(wire) {
      let machine: Machine | null = null;
      const link: Link = createLink(wire, {
        async call(op, [given]) {
          if (op === "hello") {
            const met = greet(link, given);
            machine = met.machine;
            return { forget: met.forget };
          }
          if (!machine) throw new Error("Say hello first.");
          if (op === "link") return join(machine, folder.parse(given));
          if (op === "unlink") {
            const project = projectById(String(given));
            if (project?.localMachine?.id === machine.id) release(project);
            return;
          }
          throw new Error("That is not something this server does.");
        },
      });
      return {
        receive: link.receive,
        close(error) {
          link.close(error);
          if (machine) goOffline(machine);
        },
      };
    },

    unlink(projectId) {
      const project = projectById(projectId);
      if (!project?.localMachine) return;
      const machine = online.get(project.localMachine.id);
      release(project);
      // If it is offline, it is told when it next says hello.
      machine?.link.call("forget", projectId).catch(() => {});
    },
  };
}
