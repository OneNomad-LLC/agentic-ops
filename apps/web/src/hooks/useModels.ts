import { useMemo } from "react";
import { availableModels } from "@agentic-ops/shared";
import { useSnapshot } from "./useSnapshot";

/** Every model a bot can be given now, the Claude plan's first. */
export function useModels(): string[] {
  const providers = useSnapshot()?.aiProviders;
  return useMemo(() => availableModels(providers ?? []), [providers]);
}
