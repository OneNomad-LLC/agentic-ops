import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { remote } from "../state/backend";
import { useSnapshot } from "./useSnapshot";

const PAGE = 200;

/** Entries that are too old for the snapshot, a page at a time. `all` gets the first page without being asked. */
export function useEarlier<T>(list: string, all = false) {
  const held = useSnapshot()?.earlier[list] ?? 0;
  const [pages, setPages] = useState(all ? 1 : 0);
  // While this is open, more may move out of the snapshot. Asking again by the new count leaves no gap.
  const [heldAtFirst, setHeldAtFirst] = useState(held);
  const count = pages === 0 ? 0 : Math.min(held, pages * PAGE + (held - Math.min(heldAtFirst, held)));
  const { data, isFetching } = useQuery({
    queryKey: ["earlier", list, count, held],
    enabled: remote !== null && count > 0,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    queryFn: async () => {
      const response = await fetch(`/api/earlier/${encodeURIComponent(list)}?last=${count}`);
      if (!response.ok) throw new Error("The earlier part could not be loaded.");
      return ((await response.json()) as { entries: T[] }).entries;
    },
  });
  const entries = count > 0 ? (data ?? []) : [];
  return {
    /** Oldest first. */
    entries,
    left: Math.max(0, held - entries.length),
    loading: isFetching,
    more() {
      if (pages === 0) setHeldAtFirst(held);
      setPages(pages + 1);
    },
  };
}
