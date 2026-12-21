/** The ChatGPT login that Codex runs on, as Codex on the server reports it. */
export interface CodexAccount {
  signedIn: boolean;
}

/** The Claude login the bots run on, as Claude Code on the server reports it. */
export interface ClaudeAccount {
  installed: boolean;
  signedIn: boolean;
  email?: string;
  /** Such as "max" or "pro". */
  plan?: string;
}
