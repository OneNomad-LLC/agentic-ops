import { z } from "zod";
import type { ConnectForm } from "./connect";

/** Models that come with the Claude plan. Any other is written "provider/model". */
export const PLAN_MODELS = ["claude-opus-5-5", "claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"];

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
  /** False for a server that costs nothing per use. */
  paid: z.boolean(),
});
export type AiProvider = z.infer<typeof aiProviderSchema>;

export const modelRef = (provider: AiProvider, model: string) => `${provider.id}/${model}`;

/** Every model a bot can be given now. */
export const availableModels = (providers: AiProvider[]) => [...PLAN_MODELS, ...providers.flatMap((provider) => provider.models.map((model) => modelRef(provider, model)))];

/** How much of the Claude plan is gone, by Anthropic's own count. It includes what the owner uses elsewhere. */
export const planStatusSchema = z.object({
  weekPct: z.number(),
  weekResetsAt: z.string(),
  sessionPct: z.number(),
  sessionResetsAt: z.string().nullable(),
  readAt: z.string(),
});
export type PlanStatus = z.infer<typeof planStatusSchema>;

export const AI_PROVIDER_FORMS: Record<AiProviderKind, ConnectForm & { label: string; description: string }> = {
  anthropic: {
    label: "Anthropic API key",
    description: "Claude, paid by use",
    help: "Each use is charged to the key's own account, apart from your Claude plan.",
    link: "https://platform.claude.com/settings/keys",
    fields: [{ name: "key", label: "API key", secret: true, placeholder: "sk-ant-..." }],
  },
  openrouter: {
    label: "OpenRouter",
    description: "Models from many companies on one key, paid by use",
    help: "Name the models to offer, as OpenRouter writes them, with commas between them.",
    link: "https://openrouter.ai/keys",
    fields: [
      { name: "key", label: "API key", secret: true, placeholder: "sk-or-..." },
      { name: "models", label: "Models", placeholder: "company/model, company/model" },
    ],
  },
  server: {
    label: "Your own model server",
    description: "Ollama, LM Studio, vLLM or a gateway",
    help: "It has to answer in Anthropic's message format, which current versions of Ollama and LM Studio do. The model needs to be good at using tools.",
    fields: [
      { name: "name", label: "Name", placeholder: "Workstation" },
      { name: "url", label: "Address", placeholder: "http://192.168.1.20:11434" },
      { name: "models", label: "Models", placeholder: "Names, with commas between them" },
      { name: "key", label: "Key, if it needs one", secret: true, optional: true },
      { name: "inputPrice", label: "Dollars per million tokens in, if it charges", optional: true },
      { name: "outputPrice", label: "Dollars per million tokens out, if it charges", optional: true },
    ],
  },
};
