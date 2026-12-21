export interface BackupStatus {
  /** Where they go, in words, or null when backups are off. */
  target: string | null;
  lastAt: string | null;
  lastSize: number | null;
  lastError: string | null;
  running: boolean;
}
