import { z } from "zod";
import type { ConnectForm } from "./connect";

/** Models on the Claude plan, until Claude Code has said which there are. Any other model is written "provider/model". */
export const FIRST_CLAUDE_MODELS = ["claude-opus-5-6", "claude-fable-5-2", "claude-sonnet-5-6", "claude-haiku-5-5"];

/** Whether a model runs on the Claude plan. */
export const onClaudePlan = (model: string) => /^claude-[a-z0-9.-]+$/.test(model);

/** "claude-opus-5-6" is of the opus family, version 5.6. Some older ones end in a date. */
function partsOf(model: string): { family: string; version: number } {
  const [, family = model, major = "0", minor = "0"] = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model) ?? [];
  return { family, version: Number(major) * 100 + Number(minor) };
}

/** The newest model of a family, given as "opus" or as any model of it. The same is given back when there is none. */
export function newestClaude(models: string[], of: string): string {
  const { family } = partsOf(of);
  const [newest] = models.filter((model) => onClaudePlan(model) && partsOf(model).family === family).sort((a, b) => partsOf(b).version - partsOf(a).version);
  return newest ?? of;
}

/** The newest of every family, in the order given, and then all older ones. */
export function newestFirst(models: string[]): string[] {
  const isNewest = (model: string) => newestClaude(models, model) === model;
  return [...models.filter(isNewest), ...models.filter((model) => !isNewest(model))];
}

export const effortLevels = ["low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof effortLevels)[number];

/** The levels each model takes, by the model's name. */
export const effortsSchema = z.record(z.string(), z.array(z.enum(effortLevels)));
export type Efforts = z.infer<typeof effortsSchema>;

export const aiProviderKinds = ["anthropic", "openrouter", "server"] as const;
export type AiProviderKind = (typeof aiProviderKinds)[number];

/** Somewhere to run bots besides the Claude plan: a key that is paid by use, or a model server of the owner's own. */
export const aiProviderSchema = z.object({
  /** Short and readable, because it is the first half of a model's name, such as "openrouter". */
  id: z.string(),
  /** "codex" is the owner's ChatGPT plan. It is signed in to, not filled in on a form. */
  kind: z.enum([...aiProviderKinds, "codex"]),
  label: z.string(),
  models: z.array(z.string()),
  efforts: effortsSchema.optional(),
  /** False for a server that costs nothing per use. */
  paid: z.boolean(),
  /** The owner's computer it runs on, reached through the desktop app. Away while that is not connected. */
  machine: z.object({ id: z.string(), name: z.string(), port: z.number(), away: z.boolean() }).optional(),
});
export type AiProvider = z.infer<typeof aiProviderSchema>;

export const modelRef = (provider: AiProvider, model: string) => `${provider.id}/${model}`;

/** How hard a model can be told to think. Empty when it has no such choice. */
export function effortsOf({ claudeEfforts, aiProviders }: { claudeEfforts?: Efforts; aiProviders: AiProvider[] }, ref: string): EffortLevel[] {
  const slash = ref.indexOf("/");
  const model = ref.slice(slash + 1);
  const provider = slash < 0 ? undefined : aiProviders.find(({ id }) => id === ref.slice(0, slash));
  // An older Claude that is no longer listed. Claude Code takes the nearest level that one has.
  if (slash < 0 || provider?.kind === "anthropic") return claudeEfforts?.[model] ?? ["low", "medium", "high"];
  return provider?.efforts?.[model] ?? [];
}

/** Every model a bot can be given now. */
export const availableModels = (claude: string[], providers: AiProvider[]) => [...claude, ...providers.flatMap((provider) => provider.models.map((model) => modelRef(provider, model)))];

/** How much of the Claude plan is gone, by Anthropic's own count. It includes what the owner uses elsewhere. */
export const planStatusSchema = z.object({
  weekPct: z.number(),
  weekResetsAt: z.string(),
  sessionPct: z.number(),
  sessionResetsAt: z.string().nullable(),
  readAt: z.string(),
});
export type PlanStatus = z.infer<typeof planStatusSchema>;

/** Subscriptions that bots run on through a login: Claude's through Claude Code, ChatGPT's through Codex. */
export const aiLoginSchema = z.enum(["claude", "codex"]);
export type AiLogin = z.infer<typeof aiLoginSchema>;

/** One signed-in subscription. The owner can have several of a kind, and they are used in the order they are kept in. */
export const aiAccountSchema = z.object({
  id: z.string(),
  kind: aiLoginSchema,
  email: z.string().nullable(),
  /** Such as "max" or "plus". */
  plan: z.string().nullable(),
  signedIn: z.boolean(),
  /** Null until it has been read. */
  usage: planStatusSchema.nullable(),
});
export type AiAccount = z.infer<typeof aiAccountSchema>;

/** The accounts bots may use now: all that are signed in when the owner lets work switch between them, or else the first. */
export function accountsInUse(accounts: AiAccount[], kind: AiLogin, switching: AiLogin[]): AiAccount[] {
  const mine = accounts.filter((account) => account.kind === kind);
  return switching.includes(kind) ? mine.filter((account) => account.signedIn) : mine.slice(0, 1);
}

/** The list with one account ahead of the others of its kind. */
export function withFirst(accounts: AiAccount[], id: string): AiAccount[] {
  const chosen = accounts.find((account) => account.id === id);
  return chosen ? [chosen, ...accounts.filter((account) => account !== chosen)] : accounts;
}

export const AI_PROVIDER_FORMS: Record<AiProviderKind, ConnectForm & { label: string; description: string }> = {
  anthropic: {
    label: "Anthropic API key",
    description: "Claude, pay-per-use",
    help: "Charged to the key, not your Claude plan.",
    link: "https://platform.claude.com/settings/keys",
    fields: [{ name: "key", label: "API key", secret: true, placeholder: "sk-ant-..." }],
  },
  openrouter: {
    label: "OpenRouter",
    description: "Many models on one key, pay-per-use",
    help: "Write model names as OpenRouter does.",
    link: "https://openrouter.ai/keys",
    fields: [
      { name: "key", label: "API key", secret: true, placeholder: "sk-or-..." },
      { name: "models", label: "Models", placeholder: "company/model, company/model" },
    ],
  },
  server: {
    label: "Model server",
    description: "Ollama, LM Studio, vLLM or a gateway",
    help: "Needs Anthropic's message format, which Ollama and LM Studio have, and a model that is good with tools. For one on your own computer, use the desktop app there.",
    fields: [
      { name: "name", label: "Name", placeholder: "Workstation" },
      { name: "url", label: "Address", placeholder: "http://192.168.1.20:11434" },
      { name: "models", label: "Models", placeholder: "model, model" },
      { name: "key", label: "API key (optional)", secret: true, optional: true },
      { name: "inputPrice", label: "Input price, $ per million tokens (optional)", optional: true },
      { name: "outputPrice", label: "Output price, $ per million tokens (optional)", optional: true },
    ],
  },
};
