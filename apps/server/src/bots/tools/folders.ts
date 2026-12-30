import { posix } from "node:path";
import { PassThrough } from "node:stream";
import type { Bot } from "@agentic-ops/shared";
import { z } from "zod";
import type { Ops } from "../../ops";
import type { CommandOptions, CommandResult, Computers } from "../../sandbox/computers";
import type { Snapshots } from "../snapshots";
import { inWorkspace, oneLine, shellOutput } from "./computer";
import { defineTool, ToolError, type BotTool } from "./tool";

const MAX_COPY = 2 * 1024 ** 3;

type Run = (argv: string[], options?: CommandOptions) => Promise<CommandResult>;

async function must(run: Run, argv: string[], signal: AbortSignal) {
  const { code, stderr } = await run(argv, { signal });
  if (code !== 0) throw new ToolError(stderr.trim() || "That did not work.");
}

/** Packs a file or folder in one computer and unpacks it in the other, without keeping it on the server. */
async function copy(from: Run, path: string, to: Run, into: string, signal: AbortSignal) {
  // These also start both computers, and say what is wrong before anything moves.
  await must(from, ["ls", "-d", "--", path], signal);
  await must(to, ["mkdir", "-p", "--", into], signal);
  const failed = new AbortController();
  const both = AbortSignal.any([signal, failed.signal]);
  const stream = new PassThrough();
  const end = async (work: Promise<CommandResult>) => {
    try {
      const { code, stderr } = await work;
      if (code !== 0) throw new ToolError(stderr.trim() || "The copy was cut off. The limit is 2 GB.");
    } catch (error) {
      failed.abort(error);
      throw error;
    }
  };
  const done = Promise.all([
    end(from(["tar", "-cf", "-", "-C", posix.dirname(path), "--", posix.basename(path)], { output: stream, outputLimit: MAX_COPY, signal: both })),
    end(to(["tar", "-xf", "-", "--no-same-owner", "-C", into], { input: stream, signal: both })),
  ]);
  await done.finally(() => stream.destroy());
}

/** For a permanent agent with folders on the owner's own computer, each held by a separate computer that runs there. */
export function folderTools(ops: Ops, computers: Computers, bot: Bot): BotTool[] {
  const mine = () => ops.snap().agentFolders.filter((folder) => folder.agentId === bot.id);
  if (bot.kind !== "agent" || mine().length === 0) return [];

  function find(name: string) {
    const folder = mine().find((entry) => entry.name === name);
    if (!folder) throw new ToolError(`You have no folder called ${name}. Yours: ${mine().map((entry) => entry.name).join(", ") || "none"}.`);
    return folder;
  }
  const list = mine()
    .map(({ name, path, machine, readOnly, offline }) => `"${name}" (${path} on ${machine.name}, ${readOnly ? "read only" : "can be changed"}${offline ? ", offline now" : ""})`)
    .join(", ");
  const folder = z.string().max(300).describe("Its name, as listed");

  return [
    defineTool({
      name: "linked_folder_bash",
      description: `Run a bash command in a folder of the owner's own computer. It runs in a separate Linux computer there, which has the folder as /workspace, starts in it, and sees nothing else of either computer. These are the owner's real files and there is no undo: read freely, change only what you were asked to, and delete nothing without the owner's go-ahead. A folder cannot be used while its computer is offline. Your folders: ${list}`,
      input: {
        folder,
        command: z.string().min(1).max(100_000),
        description: z.string().max(200).describe("What it does, in a few plain words the owner will see"),
        timeout_seconds: z.number().int().min(1).max(600).default(120),
      },
      view: ({ folder: name, command, description }) => ({ name: "shell", summary: `${name}: ${oneLine(description || command)}`, input: command }),
      run: async (_bot, { folder: name, command, timeout_seconds }, signal) => shellOutput(await computers.shellInLinked(find(name).id, command, timeout_seconds, signal), timeout_seconds, computers, bot),
    }),
    defineTool({
      name: "linked_folder_copy",
      description: "Copy a file or a whole folder between a folder of the owner's own computer and your computer, such as to look at an image with read_file or to hand over something you made. It replaces what has the same name.",
      input: {
        folder,
        direction: z.enum(["to_my_computer", "to_linked_folder"]),
        path: z.string().min(1).max(4000).describe("What to copy, relative to the folder it is in now"),
        into: z.string().max(4000).default(".").describe("The folder it goes into, relative to /workspace there. Created if needed"),
      },
      view: ({ folder: name, direction, path }) => ({ name: "copy_file", summary: direction === "to_my_computer" ? `Copied ${path} from ${name}` : `Copied ${path} to ${name}` }),
      async run(_bot, { folder: name, direction, path, into }, signal) {
        const linked = find(name);
        if (direction === "to_linked_folder" && linked.readOnly) throw new ToolError(`${name} can only be read.`);
        if (inWorkspace(path) === "/") throw new ToolError("That is not something to copy.");
        const there: Run = (argv, options) => computers.runInLinked(linked.id, argv, options);
        const here: Run = (argv, options) => computers.run(bot.id, argv, options);
        const [from, to] = direction === "to_my_computer" ? [there, here] : [here, there];
        await copy(from, inWorkspace(path), to, inWorkspace(into), signal);
        return `Copied it to ${posix.join(inWorkspace(into), posix.basename(inWorkspace(path)))}${direction === "to_my_computer" ? " on your computer" : ` in ${name}`}.`;
      },
    }),
  ];
}

/** For a project in a folder on the owner's own computer, when the owner lets its bots run commands on that computer itself. */
export function directTools(ops: Ops, computers: Computers, snapshots: Pick<Snapshots, "during">, bot: Bot): BotTool[] {
  const { localDirect, localMachine, localFolder } = ops.projectById(bot.projectId) ?? {};
  if (!localDirect || !localMachine) return [];
  const system = ops.snap().machines.find(({ id }) => id === localMachine.id)?.system ?? "their system";
  return [
    defineTool({
      name: "owner_computer_shell",
      description: `Run a command directly on ${localMachine.name}, the owner's own computer, in ${system === "Windows" ? "Windows PowerShell 5.1" : `their login shell on ${system}`}. It starts in ${localFolder}, which is the same folder as your /workspace: read and edit files there as usual, and use this for git, to install the project's dependencies, and to build, test and run it with the owner's own programs and graphics card. Do not install dependencies or commit with bash in this folder: what it installs is for Linux and breaks what is here, and its git can take the line endings of another system for changes. It is not a sandbox. It runs as the owner, on the computer they use, and there is no undo: stay in the project's folder, leave their other files, programs and settings alone, never look for passwords or keys, and ask first when the work needs more than that. stdout and stderr come back together. To leave a server running, start it as a separate process with its output in a file, and stop it when you are done.`,
      input: {
        // Windows takes no longer line than 32,767 characters.
        command: z.string().min(1).max(20_000),
        description: z.string().max(200).describe("What it does, in a few plain words the owner will see"),
        timeout_seconds: z.number().int().min(1).max(600).default(120),
      },
      view: ({ command, description }) => ({ name: "shell", summary: `On ${localMachine.name}: ${oneLine(description || command)}`, input: command }),
      async run(_bot, { command, timeout_seconds }, signal) {
        const result = await snapshots.during(bot, signal, () => computers.shellDirect(bot.id, command, timeout_seconds, signal));
        return shellOutput(result, timeout_seconds, computers, bot);
      },
    }),
  ];
}
