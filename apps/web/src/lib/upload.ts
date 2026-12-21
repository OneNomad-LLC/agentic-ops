import { remote } from "../state/backend";

/** Puts a file in the folder a bot works in and returns the path the bot will find it at. */
export async function uploadTo(botId: string, file: File): Promise<string> {
  if (!remote) return file.name;
  const body = new FormData();
  body.set("file", file);
  const response = await fetch(`/api/files/bot/${botId}`, { method: "POST", body, credentials: "include" });
  const reply = (await response.json().catch(() => ({}))) as { path?: string; error?: string };
  if (!response.ok || !reply.path) throw new Error(reply.error ?? `${file.name} could not be uploaded.`);
  return reply.path;
}
