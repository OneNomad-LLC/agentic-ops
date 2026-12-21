/** Where the usual programs that run models listen, unless their owner changed it. */
const USUAL: [port: number, name: string][] = [
  [11434, "Ollama"],
  [1234, "LM Studio"],
  [8080, "llama.cpp"],
  [8000, "vLLM"],
  [1337, "Jan"],
];

export interface FoundModels {
  port: number;
  name: string;
  models: string[];
}

/** Looks for model servers on this computer. Anything else that happens to use one of the ports is left out. */
export async function findModels(places = USUAL): Promise<FoundModels[]> {
  const found = await Promise.all(
    places.map(async ([port, name]) => {
      try {
        const reply = await fetch(`http://localhost:${port}/v1/models`, { signal: AbortSignal.timeout(2500) });
        const { data } = (await reply.json()) as { data?: { id?: unknown; owned_by?: unknown }[] };
        if (!Array.isArray(data)) return null;
        // They cannot hold a conversation.
        const models = data.flatMap(({ id }) => (typeof id === "string" && !/embed/i.test(id) ? [id] : []));
        return { port, name: data[0]?.owned_by === "llamacpp" ? "llama.cpp" : name, models };
      } catch {
        return null;
      }
    }),
  );
  return found.filter((entry) => entry !== null && entry.models.length > 0) as FoundModels[];
}
