import { useQuery } from "@tanstack/react-query";
import type { Snapshot } from "@agentic-ops/shared";
import { backend } from "../state/backend";

export const snapshotKey = ["snapshot"] as const;

export function useSnapshot(): Snapshot | undefined {
  const { data } = useQuery({
    queryKey: snapshotKey,
    queryFn: () => backend.snapshot(),
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data;
}