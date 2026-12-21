import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Database } from "better-sqlite3";

export type Fields = Record<string, string>;

export interface Vault {
  put(id: string, fields: Fields): void;
  get(id: string): Fields | null;
  remove(id: string): void;
}

/**
 * Passwords and keys, encrypted with AES-256-GCM. The key sits in its own file beside the database, so a copy of the
 * database alone gives nothing away. Each entry is bound to its id and cannot be swapped for another.
 */
export function openVault(db: Database, dataDir: string): Vault {
  db.exec("CREATE TABLE IF NOT EXISTS vault (id TEXT PRIMARY KEY, body BLOB NOT NULL)");
  const put = db.prepare("INSERT OR REPLACE INTO vault (id, body) VALUES (?, ?)");
  const get = db.prepare("SELECT body FROM vault WHERE id = ?");
  const remove = db.prepare("DELETE FROM vault WHERE id = ?");
  const file = join(dataDir, "vault-key");
  if (!existsSync(file)) {
    if (db.prepare("SELECT 1 FROM vault").get()) throw new Error(`${file} is missing, so the saved passwords and keys cannot be read. Restore it from a backup.`);
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  }
  const key = Buffer.from(readFileSync(file, "utf8").trim(), "hex");

  return {
    put(id, fields) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(id));
      const body = Buffer.concat([cipher.update(JSON.stringify(fields), "utf8"), cipher.final()]);
      put.run(id, Buffer.concat([iv, cipher.getAuthTag(), body]));
    },
    get(id) {
      const row = get.get(id) as { body: Buffer } | undefined;
      if (!row) return null;
      const decipher = createDecipheriv("aes-256-gcm", key, row.body.subarray(0, 12)).setAAD(Buffer.from(id)).setAuthTag(row.body.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(row.body.subarray(28)), decipher.final()]).toString("utf8")) as Fields;
    },
    remove: (id) => void remove.run(id),
  };
}
