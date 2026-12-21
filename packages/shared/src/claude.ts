/** How a sign-in that was started is going. */
export interface SignInState {
  /** It still waits for the owner's approval. */
  waiting: boolean;
  /** Why the last one failed. */
  problem?: string;
}

/** The ChatGPT login that Codex runs on, as Codex on the server reports it. */
export interface CodexAccount extends SignInState {
  signedIn: boolean;
}

/** The Claude login the bots run on, as Claude Code on the server reports it. */
export interface ClaudeAccount extends SignInState {
  installed: boolean;
  signedIn: boolean;
  email?: string;
  /** Such as "max" or "pro". */
  plan?: string;
}
