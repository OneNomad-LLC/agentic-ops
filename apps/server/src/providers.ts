import { join } from "node:path";
import { accountsInUse, AI_PROVIDER_FORMS, onClaudePlan, type AiLogin, type AiProvider, type AiProviderKind } from "@agentic-ops/shared";
import { accountEnv, shareConversations } from "./ai-accounts";
import { codexModels } from "./codex";
import { config } from "./config";
import type { Machines } from "./machines";
import { nowIso, type Ops } from "./ops";
import type { Fields, Vault } from "./vault";

const OPENROUTER = "https://openrouter.ai/api";

/** Dollars per million tokens. */
interface Price {
  input: number;
  output: number;
}

/** How to run one model in Claude Code, and who pays. */
export interface Access {
  /** What it draws on, for telling limits apart: a subscription's id or a provider's. */
  source: string;
  pay: "plan" | "money" | "free";
  model: string;
  env: Record<string, string>;
  /** Anthropic's own service, where web search and effort levels work and Claude Code knows the prices. */
  anthropic: boolean;
  price?: Price;
  /** Set when it runs on a subscription, in the program that goes with it. Everything else runs in Claude Code. */
  login?: AiLogin;
}

export interface Providers {
  /** Tries the details, and saves them only if they work. */
  connect(kind: AiProviderKind, given: Fields): Promise<AiProvider>;
  remove(id: string): void;
  /** Looks again at what an Anthropic key can use. The other lists are the owner's own. */
  refresh(): Promise<void>;
  /** Every way to run a model now, best first. More than one when there are several subscriptions. */
  access(ref: string): Access[];
}

/** For a model whose size nobody says. Claude Code would take a million for granted, and run into the end. */
const USUAL_CONTEXT = 128_000;
/** With less, there is no room for a bot's instructions, its tools and some work. */
const LEAST_CONTEXT = 32_000;
/** A big model on somebody's own computer is loaded from disk first. */
const LOAD_MS = 5 * 60_000;

const list = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))];
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "server";

async function ask(url: string, headers: Record<string, string>, body?: unknown, within = 60_000): Promise<unknown> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(within),
  }).catch((error: Error) => {
    throw new Error(`Could not reach ${new URL(url).host}: ${(error.cause as Error | undefined)?.message ?? error.message}`);
  });
  const text = await response.text();
  if (response.status === 401 || response.status === 403) throw new Error("That key was not accepted.");
  if (!response.ok) throw new Error(`${new URL(url).host} answered with an error (${response.status}): ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

interface Described {
  id?: string;
  name?: string;
  meta?: { n_ctx?: number };
  max_model_len?: number;
  loaded_context_length?: number;
  context_length?: number;
}

/** How much each model reads at a time, from the servers that say so. Each has its own way. */
async function contexts(base: string, headers: Record<string, string>): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for (const path of ["/v1/models", "/api/v0/models", "/api/ps"]) {
    const reply = (await ask(`${base}${path}`, headers, undefined, 10_000).catch(() => null)) as { data?: Described[]; models?: Described[] } | null;
    // llama.cpp and vLLM, then LM Studio, then Ollama.
    const described = path === "/api/ps" ? reply?.models : reply?.data;
    for (const entry of Array.isArray(described) ? described : []) {
      const size = entry.meta?.n_ctx ?? entry.max_model_len ?? entry.loaded_context_length ?? (path === "/api/ps" ? entry.context_length : undefined);
      const name = entry.id ?? entry.name;
      if (name && size) sizes.set(name, size);
    }
  }
  return sizes;
}

export function createProviders(ops: Ops, vault: Vault, machines: Machines): Providers {
  /**
   * Bots on a key run from a folder of their own, so the plan's login can never be sent to another company. The two
   * share their saved conversations, which lets a chat move from one to the other.
   */
  const configDir = join(config.dataDir, "claude-keys");
  shareConversations(configDir);

  function subscriptions(login: AiLogin, model: string): Access[] {
    const { aiAccounts, workspace } = ops.snap();
    const inUse = accountsInUse(aiAccounts, login, workspace.switchAccounts).map(({ id }) => id);
    // Claude Code says itself that it is not signed in, which tells the owner what to do.
    if (login === "claude") return (inUse.length ? inUse : [login]).map((id) => ({ source: id, login, pay: "plan", model, env: accountEnv(login, id), anthropic: true }));
    const has = (id: string) => codexModels(id).includes(model);
    const able = inUse.filter(has);
    // A model that only another account has was picked for that account.
    const ids = able.length ? able : aiAccounts.filter((account) => account.kind === login && account.signedIn && has(account.id)).map(({ id }) => id);
    return ids.map((id) => ({ source: id, login, pay: "free", model, env: accountEnv(login, id), anthropic: false }));
  }

  /** Models that work, with their prices when the provider gives them. */
  async function check(kind: AiProviderKind, fields: Fields): Promise<{ models: string[]; prices: Record<string, Price>; sizes?: Record<string, number> }> {
    const key = fields.key ?? "";
    if (kind === "anthropic") {
      const { data } = (await ask("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": key, "anthropic-version": "2023-06-01" })) as { data: { id: string }[] };
      const models = ops.snap().claudeModels.filter((model) => data.some(({ id }) => id.startsWith(model)));
      if (models.length === 0) throw new Error("That key cannot use any current Claude model.");
      return { models, prices: {} };
    }
    const models = list(fields.models ?? "");
    if (models.length === 0) throw new Error("Name at least one model.");
    if (kind === "openrouter") {
      await ask(`${OPENROUTER}/v1/key`, { Authorization: `Bearer ${key}` });
      const { data } = (await ask(`${OPENROUTER}/v1/models`, {})) as { data: { id: string; context_length?: number; pricing: { prompt: string; completion: string } }[] };
      const prices: Record<string, Price> = {};
      const sizes: Record<string, number> = {};
      for (const model of models) {
        const found = data.find(({ id }) => id === model);
        if (!found) throw new Error(`OpenRouter has no model called ${model}.`);
        prices[model] = { input: Number(found.pricing.prompt) * 1e6, output: Number(found.pricing.completion) * 1e6 };
        if (found.context_length) sizes[model] = found.context_length;
      }
      return { models, prices, sizes };
    }
    const base = new URL(fields.url ?? "");
    if (base.protocol !== "http:" && base.protocol !== "https:") throw new Error("The address has to start with http:// or https://.");
    const headers = { "anthropic-version": "2023-06-01", ...(key ? { Authorization: `Bearer ${key}`, "x-api-key": key } : {}) };
    const address = (fields.url ?? "").replace(/\/+$/, "");
    for (const model of models) {
      const reply = (await ask(`${address}/v1/messages`, headers, { model, max_tokens: 1, messages: [{ role: "user", content: "Hi" }] }, LOAD_MS)) as { type?: string };
      if (reply.type !== "message") throw new Error(`That address did not answer in Anthropic's message format for ${model}.`);
    }
    const known = await contexts(address, headers);
    const sizes: Record<string, number> = {};
    for (const model of models) {
      const size = known.get(model) ?? known.get(`${model}:latest`);
      if (!size) continue;
      if (size < LEAST_CONTEXT) throw new Error(`${model} is set to read ${size.toLocaleString("en-US")} tokens at a time, and a bot needs at least ${LEAST_CONTEXT.toLocaleString("en-US")}. Raise its context length there, then try again.`);
      sizes[model] = size;
    }
    const price = { input: Number(fields.inputPrice) || 0, output: Number(fields.outputPrice) || 0 };
    return { models, sizes, prices: Object.fromEntries(models.map((model) => [model, price])) };
  }

  /** Where a model on one of the owner's computers is, once the way there is open. */
  const portOf = (url: URL) => Number(url.port) || (url.protocol === "https:" ? 443 : 80);
  for (const { id } of ops.snap().aiProviders) {
    const saved = vault.get(`ai_${id}`);
    if (saved?.machine && saved.url) machines.relays.open(saved.machine, portOf(new URL(saved.url))).catch((error) => console.error("Could not open the way to a model:", error));
  }

  /** Two computers may both run Ollama. A second one gets a number. */
  function freeId(id: string, machine: string | undefined) {
    if (!machine) return id;
    const taken = new Set(ops.snap().aiProviders.map((provider) => provider.id));
    let free = id;
    for (let n = 2; taken.has(free); n++) free = `${id}-${n}`;
    return free;
  }

  return {
    async connect(kind, given) {
      const fields: Fields = {};
      for (const { name, label, optional } of AI_PROVIDER_FORMS[kind].fields) {
        const value = given[name]?.trim();
        if (value) fields[name] = value;
        else if (!optional) throw new Error(`${label} is missing.`);
      }
      if (kind === "server" && !URL.canParse(fields.url ?? "")) throw new Error("That address could not be read. It looks like http://192.168.1.20:11434.");
      const machine = kind === "server" ? given.machine : undefined;
      const there = machine ? machines.nameOf(machine) : null;
      if (machine && !there) throw new Error("That computer is not connected.");
      const reached = machine ? { ...fields, url: await machines.relays.open(machine, portOf(new URL(fields.url ?? ""))) } : fields;
      const all = ops.snap().aiProviders;
      const port = machine ? portOf(new URL(fields.url ?? "")) : null;
      const same = machine && all.find((provider) => provider.machine?.id === machine && provider.machine.port === port);
      const id = same ? same.id : kind === "server" ? freeId(slug(fields.name ?? ""), machine) : kind;
      const before = all.find((provider) => provider.id === id);
      if (before && (before.kind !== kind || before.machine?.id !== machine)) throw new Error("That name is taken. Pick another.");
      const { models, prices, sizes } = await check(kind, reached).catch((error: Error) => {
        throw machine ? new Error(`Nothing usable answered at ${fields.url} on ${there}. ${error.message}`) : error;
      });
      const paid = kind !== "server" || Object.values(prices).some((price) => price.input > 0 || price.output > 0);
      const provider: AiProvider = { id, kind, label: fields.name ?? AI_PROVIDER_FORMS[kind].label, models, paid, ...(machine && there && { machine: { id: machine, name: there, port: portOf(new URL(fields.url ?? "")), away: false } }) };
      vault.put(`ai_${id}`, { key: fields.key ?? "", url: (fields.url ?? "").replace(/\/+$/, ""), prices: JSON.stringify(prices), sizes: JSON.stringify(sizes ?? {}), at: nowIso(), ...(machine && { machine }) });
      ops.emit({ type: "ai_provider_upsert", provider });
      ops.record("safety", "You", null, null, `Connected ${provider.label}${there ? ` on ${there}` : ""} for bots to run on`);
      return provider;
    },

    remove(id) {
      const provider = ops.snap().aiProviders.find((entry) => entry.id === id);
      vault.remove(`ai_${id}`);
      if (!provider) return;
      ops.emit({ type: "ai_provider_removed", id });
      ops.record("safety", "You", null, null, `Removed ${provider.label}`);
    },

    async refresh() {
      for (const provider of ops.snap().aiProviders.filter(({ kind }) => kind === "anthropic")) {
        const { models } = await check("anthropic", { key: vault.get(`ai_${provider.id}`)?.key ?? "" });
        if (JSON.stringify(models) !== JSON.stringify(provider.models)) ops.emit({ type: "ai_provider_upsert", provider: { ...provider, models } });
      }
    },

    access(ref) {
      if (onClaudePlan(ref)) return subscriptions("claude", ref);
      const at = ref.indexOf("/");
      const provider = ops.snap().aiProviders.find((entry) => entry.id === ref.slice(0, at));
      const model = ref.slice(at + 1);
      if (provider?.kind === "codex") return subscriptions("codex", model);
      const saved = provider && vault.get(`ai_${provider.id}`);
      if (!provider || !saved || !provider.models.includes(model)) return [];
      const url = saved.machine ? machines.relays.urlOf(saved.machine, portOf(new URL(saved.url ?? ""))) : (saved.url ?? "");
      if (url === null) return [];
      const common = { source: provider.id, pay: provider.paid ? ("money" as const) : ("free" as const), model };
      const base = { ...accountEnv("claude", "claude"), CLAUDE_CONFIG_DIR: configDir };
      if (provider.kind === "anthropic") return [{ ...common, env: { ...base, ANTHROPIC_API_KEY: saved.key ?? "" }, anthropic: true }];
      const context = (JSON.parse(saved.sizes ?? "{}") as Record<string, number>)[model] ?? USUAL_CONTEXT;
      return [{
        ...common,
        anthropic: false,
        price: (JSON.parse(saved.prices ?? "{}") as Record<string, Price>)[model],
        env: {
          ...base,
          ANTHROPIC_BASE_URL: provider.kind === "openrouter" ? OPENROUTER : url,
          ANTHROPIC_AUTH_TOKEN: saved.key || "none",
          // Claude Code uses smaller models for small jobs. There is only this one here.
          ANTHROPIC_DEFAULT_OPUS_MODEL: model,
          ANTHROPIC_DEFAULT_SONNET_MODEL: model,
          ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
          CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(context),
          CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(Math.min(32_000, Math.floor(context / 4))),
          CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1",
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        },
      }];
    },
  };
}
