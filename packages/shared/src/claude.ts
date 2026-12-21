/** How a sign-in that was started is going. */
export interface SignInState {
  /** It still waits for the owner's approval. */
  waiting: boolean;
  /** Why the last one failed. */
  problem?: string;
}

export interface ClaudeSignInState extends SignInState {
  /** Whether Claude Code is on the server. */
  installed: boolean;
}
