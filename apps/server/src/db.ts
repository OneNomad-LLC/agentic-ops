import { join } from "node:path";
import Database from "better-sqlite3";
import { config } from "./config";

export const db = new Database(join(config.dataDir, "agentic-ops.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
