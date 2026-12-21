import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import type { AiAccount, AiLogin } from "@agentic-ops/shared";
import { config } from "./config";
import type { Ops } from "./ops";

/** The first account of a kind has the name of the kind, and the folder from before there could be more. */
const homeOf = (kind: AiLogin, id: string) => join(config.dataDir, ...(id === kind ? [kind] : [`${kind}-accounts`, id]));

/**
 * Claude Code and Codex keep each login in a folder of its own, and nothing in this server reads it. The environment is
 * built from scratch so a key set for the server is never used by accident.
 */
export const accountEnv = (kind: AiLogin, id: string): Record<string, string> => ({
  HOME: homedir(),
  PATH: process.env.PATH ?? "",
  [kind === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"]: homeOf(kind, id),
});

/** Lets a folder of Claude Code's use the conversations of the first one, so a chat can move between logins and keys. */
export function shareConversations(home: string) {
  const projects = join(homeOf("claude", "claude"), "projects");
  mkdirSync(projects, { recursive: true, mode: 0o700 });
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    symlinkSync(relative(home, projects), join(home, "projects"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

export function prepareHome(kind: AiLogin, id: string): string {
  const home = homeOf(kind, id);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (kind === "claude" && id !== kind) shareConversations(home);
  return home;
}

/** What Claude Code or Codex says about a login. */
export interface Login {
  signedIn: boolean;
  email: string | null;
  plan: string | null;
  /** The same for two logins to one subscription. Null when it does not say. */
  identity: string | null;
}

interface Program {
  read(id: string): Promise<Login>;
  signOut(id: string): Promise<void>;
}

/** The owner's subscriptions of one kind. */
export function createAiAccounts(ops: Ops, kind: AiLogin, { read, signOut }: Program) {
  const mine = () => ops.snap().aiAccounts.filter((account) => account.kind === kind);
  const find = (id: string) => mine().find((account) => account.id === id);

  function save(id: string, { signedIn, email, plan }: Login) {
    const before = find(id);
    const account: AiAccount = { id, kind, email: email ?? before?.email ?? null, plan: plan ?? before?.plan ?? null, signedIn, usage: before?.usage ?? null };
    if (JSON.stringify(before) === JSON.stringify(account)) return;
    const all = ops.snap().aiAccounts;
    ops.emit({ type: "ai_accounts", accounts: before ? all.map((entry) => (entry.id === id ? account : entry)) : [...all, account] });
  }

  async function remove(id: string) {
    await signOut(id);
    ops.emit({ type: "ai_accounts", accounts: ops.snap().aiAccounts.filter((entry) => entry.id !== id) });
    if (id !== kind) rmSync(homeOf(kind, id), { recursive: true, force: true });
  }

  return {
    find,
    remove,

    /** Where a sign-in goes: to an account that is there, or a new one. Null if the account is not there. */
    place(given: unknown): string | null {
      if (typeof given === "string") return find(given)?.id ?? null;
      return find(kind) ? `${kind}_${randomBytes(6).toString("hex")}` : kind;
    },

    /** Clears up after a sign-in to a new account that came to nothing. */
    abandon(id: string) {
      if (id !== kind && !find(id)) rmSync(homeOf(kind, id), { recursive: true, force: true });
    },

    /** Takes in a login that has just been made. Returns why not, or null. */
    async adopt(id: string): Promise<string | null> {
      const login = await read(id);
      if (!login.signedIn) return "The sign-in did not hold. Try again.";
      for (const other of mine()) {
        if (other.id === id || !login.identity || (await read(other.id)).identity !== login.identity) continue;
        await remove(id);
        return `${login.email ?? "That account"} is connected already. To add another, first switch accounts on their page.`;
      }
      save(id, login);
      return null;
    },

    /** Brings the list up to date with the logins themselves, which can end without this server hearing of it. */
    async look() {
      for (const id of new Set([kind, ...mine().map((account) => account.id)])) {
        const login = await read(id);
        if (login.signedIn || find(id)) save(id, login);
      }
    },
  };
}
export type AiAccounts = ReturnType<typeof createAiAccounts>;
