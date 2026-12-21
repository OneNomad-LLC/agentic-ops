/** What the desktop app offers its page. Missing in a browser. */
export interface Desktop {
  platform: string;
  /** Opens the owner's browser, which hands the sign-in back to the app. */
  signIn(): Promise<void>;
  /** Asks for a folder and links the project to it. Neither field means the owner changed their mind. */
  linkFolder(projectId: string): Promise<{ folder?: string; error?: string }>;
  /** Asks to let the server reach a model server on this computer. An empty answer means no. */
  shareModel(port: number): Promise<{ machine?: string; error?: string }>;
  /** Progress of a link, or null when it is over. */
  onStep(listener: (text: string | null) => void): () => void;
}

export const desktop = (window as { desktop?: Desktop }).desktop ?? null;
