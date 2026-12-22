import { useEffect } from "react";

/** Tries again by itself while something is wrong, such as when the server restarts for an update. */
export function useRetry(failed: boolean, retry: () => void) {
  useEffect(() => {
    if (!failed) return;
    const timer = setInterval(retry, 3000);
    return () => clearInterval(timer);
  }, [failed, retry]);
}
