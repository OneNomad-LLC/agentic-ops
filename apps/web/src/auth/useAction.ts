import { useState } from "react";

interface Result {
  error?: { message?: string; status?: number } | null;
}

function errorText(error: NonNullable<Result["error"]>): string {
  if (error.status === 429) return "Too many tries. Wait a moment and try again.";
  return error.message || "Something went wrong. Try again.";
}

/** Runs one server call at a time and keeps its error for showing inline. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run<T extends Result>(call: () => Promise<T>, onSuccess?: (result: T) => unknown) {
    setBusy(true);
    setError(null);
    try {
      const result = await call();
      if (result.error) setError(errorText(result.error));
      else await onSuccess?.(result);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, run };
}
