/** One request to the server, with its error in words the owner can act on. */
export async function send<T = unknown>(path: string, body?: unknown, method = "POST"): Promise<{ data?: T; error?: { message: string } }> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const reply = (await response.json().catch(() => ({}))) as T & { error?: string };
  return response.ok ? { data: reply } : { error: { message: reply.error ?? "Something went wrong. Try again." } };
}
