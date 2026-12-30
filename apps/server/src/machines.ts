import { createLink, createRemoteDriver, SandboxError, type Link, type SandboxDriver, type Wire } from "@agentic-ops/sandbox";
import type { AgentFolder, Machine as Known, Project } from "@agentic-ops/shared";
import { z } from "zod";
import { createFreezer, OFFLINE } from "./freeze";
import { nowIso, type Ops } from "./ops";
import { createRelays, type Relays } from "./relays";
import type { Runtime } from "./types";

/** A project's folder has the project's id. One for an agent has an id of its own. */
const folder = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  folder: z.string().min(1).max(4000),
  agentId: z.string().max(64).optional(),
  readOnly: z.boolean().optional(),
  direct: z.boolean().optional(),
});
type Given = z.infer<typeof folder>;
const hello = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), name: z.string().trim().min(1).max(80), system: z.string().max(40).optional(), folders: z.array(folder).max(500) });

interface Machine {
  id: string;
  name: string;
  link: Link;
}

export interface Machines {
  /** Runs sandboxes on one of the owner's machines. */
  driverFor(machine: Pick<Machine, "id" | "name">): SandboxDriver;
  /** Marks everything linked offline, until its machine is heard from. */
  begin(runtime: Runtime): void;
  /** A desktop app has connected. Returns what hands in its messages, and what to call when it is gone. */
  attach(wire: Wire): Pick<Link, "receive" | "close">;
  /** Takes a project off its folder, or a folder from an agent. */
  unlink(projectOrFolderId: string): void;
  /** Ways to model servers on these computers. */
  relays: Relays;
  nameOf(machineId: string): string | null;
  /** The owner's name for a computer, wherever it shows. */
  rename(machineId: string, name: string): void;
  /** Drops one that is away and that nothing uses. */
  remove(machineId: string): void;
}

/** The owner's own computers, connected through the desktop app, with the projects that work in a folder there and the agents that may use one. */
export function createMachines(ops: Ops): Machines {
  const online = new Map<string, Machine>();
  const drivers = new Map<string, SandboxDriver>();
  const { snap, emit, projectById, botById } = ops;
  let freezer: ReturnType<typeof createFreezer>;
  let work: Runtime;

  const linkedTo = (machineId: string) => snap().projects.filter((project) => project.localMachine?.id === machineId);
  const botsOf = (projectId: string) => snap().bots.filter((bot) => bot.projectId === projectId && !bot.archivedAt);

  /** Halts the project's work, moves it, and lets it carry on in the new place. */
  function move(project: Project, to: Pick<Project, "localFolder" | "localMachine" | "localOffline" | "localDirect">) {
    const elsewhere = project.localMachine?.id !== to.localMachine?.id || project.localFolder !== to.localFolder;
    if (elsewhere) freezer.freeze(botsOf(project.id), "Paused");
    emit({ type: "project_upsert", project: { ...project, ...to } });
    // The list of files is made again after the next turn.
    if (elsewhere) emit(...snap().files.filter((file) => file.projectId === project.id).map((file) => ({ type: "file_removed" as const, id: file.id })));
    if (to.localOffline) freezer.freeze(botsOf(project.id), OFFLINE);
    else freezer.thaw(botsOf(project.id));
  }

  function release(project: Project) {
    move(project, { localFolder: null, localMachine: null, localOffline: false, localDirect: false });
    ops.record("project", "You", project.id, null, `Unlinked ${project.name} from ${project.localFolder ?? "its folder"}`);
  }

  const agentFolder = (id: string) => snap().agentFolders.find((entry) => entry.id === id);
  const foldersOn = (machineId: string) => snap().agentFolders.filter((entry) => entry.machine.id === machineId);

  const known = (id: string) => snap().machines.find((entry) => entry.id === id);
  const modelsOn = (id: string) => snap().aiProviders.filter(({ machine }) => machine?.id === id);

  function remember(id: string, patch: Partial<Known>) {
    const before = known(id) ?? { id, name: "This computer", named: false, system: null, online: false, seenAt: null };
    emit({ type: "machine_upsert", machine: { ...before, ...patch } });
  }

  function modelsAway({ id, name }: Machine, away: boolean) {
    emit(...modelsOn(id).map((provider) => ({ type: "ai_provider_upsert" as const, provider: { ...provider, machine: { ...provider.machine!, name, away } } })));
  }

  /** The last part of the path, with a number if the agent already has a folder of that name. */
  function nameFor(agentId: string, path: string) {
    const last = path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
    const taken = new Set(snap().agentFolders.filter((entry) => entry.agentId === agentId).map((entry) => entry.name));
    let name = last;
    for (let n = 2; taken.has(name); n++) name = `${last} ${n}`;
    return name;
  }

  function give({ id: machineId, name: machineName }: Machine, agentId: string, { id, folder: path, readOnly = true }: Given) {
    const agent = botById(agentId);
    if (agent?.kind !== "agent" || agent.archivedAt) throw new SandboxError("That agent is not there, or is archived.");
    if (agentFolder(id) || projectById(id)) throw new SandboxError("That folder is linked already.");
    const given = { id, agentId, name: nameFor(agentId, path), path, readOnly, machine: { id: machineId, name: machineName }, offline: false };
    emit({ type: "agent_folder_upsert", folder: given });
    ops.record("safety", "You", null, agentId, `Let ${agent.name} ${readOnly ? "read" : "read and change"} ${path} on ${machineName}`);
  }

  function takeBack(given: AgentFolder) {
    emit({ type: "agent_folder_removed", id: given.id });
    ops.record("safety", "You", null, given.agentId, `Took ${given.path} on ${given.machine.name} from ${botById(given.agentId)?.name ?? "an agent"}`);
  }

  function join(machine: Machine, given: Given) {
    if (given.agentId) return give(machine, given.agentId, given);
    const { id, name } = machine;
    const { id: projectId, folder: path, direct = false } = given;
    const project = projectById(projectId);
    if (!project || project.status === "archived") throw new SandboxError("That project is not there, or is archived.");
    move(project, { localFolder: path, localMachine: { id, name }, localOffline: false, localDirect: direct });
    ops.record("project", "You", projectId, null, `Linked ${project.name} to ${path} on ${name}${direct ? ", and let its bots run commands on that computer itself" : ""}`);
  }

  function goOffline(machine: Machine) {
    if (online.get(machine.id) !== machine) return;
    online.delete(machine.id);
    remember(machine.id, { online: false, seenAt: nowIso() });
    for (const project of linkedTo(machine.id)) move(project, { ...project, localOffline: true });
    modelsAway(machine, true);
    // An agent has its own computer to carry on with, so it is not paused.
    emit(...foldersOn(machine.id).map((entry) => ({ type: "agent_folder_upsert" as const, folder: { ...entry, offline: true } })));
  }

  /** Two sides can disagree after one was offline. A link holds only if both still have it. */
  function greet(link: Link, given: unknown) {
    const { id, name: own, system = null, folders } = hello.parse(given);
    const saved = known(id);
    const name = saved?.named ? saved.name : own;
    const before = online.get(id);
    const machine = { id, name, link };
    if (before) goOffline(before);
    before?.link.close(new SandboxError("This computer connected again."));
    online.set(id, machine);
    remember(id, { name, system, online: true });
    const has = new Map(folders.map((entry) => [entry.id, entry]));
    for (const project of linkedTo(id)) {
      const place = has.get(project.id);
      if (place) move(project, { localFolder: place.folder, localMachine: { id, name }, localOffline: false, localDirect: place.direct ?? false });
      else release(project);
    }
    for (const entry of foldersOn(id)) {
      const held = has.get(entry.id);
      if (held?.agentId === entry.agentId) emit({ type: "agent_folder_upsert", folder: { ...entry, readOnly: held.readOnly ?? true, machine: { id, name }, offline: false } });
      else takeBack(entry);
    }
    modelsAway(machine, false);
    // A model on this computer may be what some bots were waiting for.
    work.recheck();
    return { machine, forget: folders.map((entry) => entry.id).filter((held) => (projectById(held)?.localMachine ?? agentFolder(held)?.machine)?.id !== id) };
  }

  return {
    relays: createRelays((machineId) => online.get(machineId)?.link ?? null),
    nameOf: (machineId) => online.get(machineId)?.name ?? null,

    driverFor({ id, name }) {
      const driver =
        drivers.get(id) ??
        createRemoteDriver(() => {
          const machine = online.get(id);
          if (!machine) throw new SandboxError(`${known(id)?.name ?? name} is offline.`);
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
      emit(...snap().agentFolders.filter((entry) => !online.has(entry.machine.id)).map((entry) => ({ type: "agent_folder_upsert" as const, folder: { ...entry, offline: true } })));
      for (const provider of snap().aiProviders) {
        if (!provider.machine) continue;
        // Its label used to end in the computer's name, which now shows by itself.
        const label = provider.label.replace(` on ${provider.machine.name}`, "") || provider.label;
        emit({ type: "ai_provider_upsert", provider: { ...provider, label, machine: { ...provider.machine, away: !online.has(provider.machine.id) } } });
      }
      // Computers from before there was a list of them.
      const { projects, agentFolders, aiProviders } = snap();
      for (const place of [...projects.map((project) => project.localMachine), ...agentFolders.map((entry) => entry.machine), ...aiProviders.map((provider) => provider.machine)]) {
        if (place && !known(place.id)) remember(place.id, { name: place.name });
      }
      for (const { id } of snap().machines) if (!online.has(id)) remember(id, { online: false });
    },

    rename(id, given) {
      const name = given.trim().slice(0, 60);
      const before = known(id);
      if (!before || !name || name === before.name) return;
      remember(id, { name, named: true });
      const machine = online.get(id);
      if (machine) machine.name = name;
      emit(
        ...linkedTo(id).map((project) => ({ type: "project_upsert" as const, project: { ...project, localMachine: { id, name } } })),
        ...foldersOn(id).map((entry) => ({ type: "agent_folder_upsert" as const, folder: { ...entry, machine: { id, name } } })),
        ...modelsOn(id).map((provider) => ({ type: "ai_provider_upsert" as const, provider: { ...provider, machine: { ...provider.machine!, name } } })),
      );
      ops.record("safety", "You", null, null, `Renamed the computer ${before.name} to ${name}`);
    },

    remove(id) {
      const before = known(id);
      if (!before || before.online || linkedTo(id).length + foldersOn(id).length + modelsOn(id).length > 0) return;
      emit({ type: "machine_removed", id });
      ops.record("safety", "You", null, null, `Removed the computer ${before.name}`);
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
            const entry = agentFolder(String(given));
            if (project?.localMachine?.id === machine.id) release(project);
            if (entry?.machine.id === machine.id) takeBack(entry);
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

    unlink(id) {
      const project = projectById(id);
      const entry = agentFolder(id);
      const place = project?.localMachine ?? entry?.machine;
      if (!place) return;
      const machine = online.get(place.id);
      if (project) release(project);
      if (entry) takeBack(entry);
      // If it is offline, it is told when it next says hello.
      machine?.link.call("forget", id).catch(() => {});
    },
  };
}
