import type { UpdateStatus } from "@agentic-ops/shared";

/** What the desktop app offers its page. Missing in a browser. */
export interface Desktop {
  platform: string;
  /** Opens the owner's browser, which hands the sign-in back to the app. */
  signIn(): Promise<void>;
  /** Asks for a folder and links the project to it. Neither field means the owner changed their mind. */
  linkFolder(projectId: string): Promise<{ folder?: string; error?: string }>;
  /** Asks for a folder, and whether the agent may change what is in it. Older apps cannot. */
  shareFolder?(agentId: string): Promise<{ folder?: string; error?: string }>;
  /** Model servers that run on this computer now, which has this id and name. Older apps cannot. */
  findModels?(): Promise<{ machine: string; name: string; found: { port: number; name: string; models: string[] }[] }>;
  /** Asks to let the server reach a model server on this computer. An empty answer means no. */
  shareModel(port: number): Promise<{ machine?: string; error?: string }>;
  /** Waits on this computer for an approval page to send the owner back, and passes that on. Older apps cannot. */
  catchCallback?(provider: "claude" | "codex", link: string): Promise<boolean>;
  /** New versions of the app itself. Every ask is answered with how things stand. Older apps cannot. */
  updates?(ask?: "check" | "install" | "auto-on" | "auto-off"): Promise<UpdateStatus>;
  /** Progress of a link, or null when it is over. */
  onStep(listener: (text: string | null) => void): () => void;
}

export const desktop = (window as { desktop?: Desktop }).desktop ?? null;
