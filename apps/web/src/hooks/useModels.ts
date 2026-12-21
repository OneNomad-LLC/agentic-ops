import { useMemo } from "react";
import { availableModels, newestClaude } from "@agentic-ops/shared";
import { useSnapshot } from "./useSnapshot";

/** Every model a bot can be given now, the Claude plan's first. */
export function useModels(): string[] {
  const snap = useSnapshot();
  const claude = snap?.claudeModels;
  const providers = snap?.aiProviders;
  return useMemo(() => availableModels(claude ?? [], providers ?? []), [claude, providers]);
}

/** What a new chat or agent starts with. */
export const useNewestOpus = () => newestClaude(useSnapshot()?.claudeModels ?? [], "opus");
