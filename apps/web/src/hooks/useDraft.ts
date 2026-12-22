import { useCallback, useRef, useState } from "react";

function saved(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Text that is not sent yet. It outlives another page and a reload, until this tab is closed. */
export function useDraft(name: string) {
  const key = `draft:${name}`;
  const [text, show] = useState(() => saved(key));
  const now = useRef(text);
  const setText = useCallback(
    (next: string | ((before: string) => string)) => {
      now.current = typeof next === "string" ? next : next(now.current);
      show(now.current);
      try {
        if (now.current) sessionStorage.setItem(key, now.current);
        else sessionStorage.removeItem(key);
      } catch {
        // Private windows can refuse storage; the text is still in the field.
      }
    },
    [key],
  );
  return [text, setText] as const;
}
