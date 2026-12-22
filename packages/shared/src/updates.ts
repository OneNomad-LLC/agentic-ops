export interface UpdateProgress {
  label: string;
  /** Steps that are over, or percent. */
  done: number;
  total: number;
}

/** Where the server, or the desktop app, stands on new versions of itself. */
export interface UpdateStatus {
  current: string;
  /** The newest release, if it is newer than this one. */
  newer: { version: string; /** The page that says what is new in it. */ link: string } | null;
  /** ready: it is here, and used from the next start on. */
  state: "idle" | "installing" | "ready" | "failed";
  /** How far it is, when it is known. */
  progress?: UpdateProgress;
  startedAt?: string;
  /** Why the last check or install did not work, in words for the owner. */
  problem: string | null;
  checkedAt: string | null;
  auto: boolean;
  /** Whether it can install one itself. A copy run from its source cannot. */
  canInstall: boolean;
}

export const isNewer = (one: string, other: string): boolean => {
  const [a, b] = [one, other].map((version) => version.split(".").map(Number));
  const at = a!.findIndex((part, i) => part !== b![i]);
  return at !== -1 && a![at]! > (b![at] ?? 0);
};
