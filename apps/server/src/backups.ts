import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { access, constants, copyFile, mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { Encrypter, generateX25519Identity, identityToRecipient } from "age-encryption";
import type { BackupStatus } from "@agentic-ops/shared";
import type { Database } from "better-sqlite3";
import { conversationFolders } from "./bots/sessions";
import { config } from "./config";
import { DIRECTOR_ID } from "./initial";
import { nowIso, short, type Ops } from "./ops";
import type { Fields, Vault } from "./vault";

const KEEP = 14;
const NAME = /^agentic-ops-\d{4}-\d{2}-\d{2}T\d{6}Z\.tar\.gz\.age$/;
const VAULT_ID = "backup";
/** Runs once this hour has come, by the owner's clock. */
const HOUR = "03:00";

export interface Backups {
  status(): BackupStatus;
  /** Checks that the place can be written to, saves it and returns the recovery key, which is shown once and not kept. */
  set(target: Fields): Promise<string>;
  clear(): void;
  run(): Promise<void>;
  runWhenDue(now: Date): void;
}

function s3Of(fields: Fields) {
  return new S3Client({
    region: fields.region || "auto",
    ...(fields.endpoint ? { endpoint: fields.endpoint, forcePathStyle: true } : {}),
    credentials: { accessKeyId: fields.accessKey ?? "", secretAccessKey: fields.secretKey ?? "" },
    // Other makers of S3 storage do not all accept Amazon's newer checksums.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

const labelOf = (fields: Fields) => fields.folder ?? `${fields.bucket} at ${fields.endpoint ? new URL(fields.endpoint).host : "Amazon S3"}`;

/** A place to keep backups: a folder on this server, or a bucket in any S3-style storage. */
function placeOf(fields: Fields) {
  if (fields.folder) {
    const folder = fields.folder;
    return {
      async save(file: string) {
        await mkdir(folder, { recursive: true, mode: 0o700 })
          .then(() => access(folder, constants.W_OK))
          .catch(() => {
            throw new Error(`The server is not allowed to write to ${folder}. Make the folder and give it to the user that owns ${config.dataDir}.`);
          });
        const target = join(folder, basename(file));
        await copyFile(file, target);
        return (await stat(target)).size;
      },
      async prune() {
        const old = (await readdir(folder)).filter((name) => NAME.test(name)).sort().slice(0, -KEEP);
        for (const name of old) await rm(join(folder, name));
      },
    };
  }
  const client = s3Of(fields);
  const Bucket = fields.bucket ?? "";
  return {
    async save(file: string) {
      const Key = basename(file);
      await new Upload({ client, params: { Bucket, Key, Body: createReadStream(file) } }).done();
      return (await client.send(new HeadObjectCommand({ Bucket, Key }))).ContentLength ?? 0;
    },
    async prune() {
      const { Contents = [] } = await client.send(new ListObjectsV2Command({ Bucket, Prefix: "agentic-ops-" }));
      const old = Contents.map(({ Key = "" }) => Key).filter((name) => NAME.test(name)).sort().slice(0, -KEEP);
      if (old.length) await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: old.map((Key) => ({ Key })) } }));
    },
  };
}

/**
 * Packs the database, the keys beside it, conversations and every folder, encrypted so that only the recovery key opens
 * it. The server keeps just the public half. Left out: the AI logins, and packages that can be installed again.
 */
async function pack(db: Database, recipient: string, folder: string): Promise<string> {
  const staging = join(folder, "data");
  await mkdir(staging, { mode: 0o700 });
  await db.backup(join(staging, "agentic-ops.db"));
  for (const name of ["vault-key", "auth-secret"]) if (existsSync(join(config.dataDir, name))) await copyFile(join(config.dataDir, name), join(staging, name));
  const folders = [...["workspaces", "shown"].filter((name) => existsSync(join(config.dataDir, name))), ...conversationFolders()];

  const file = join(folder, `agentic-ops-${nowIso().replaceAll(":", "").replace(/\.\d+Z$/, "Z")}.tar.gz.age`);
  const tar = spawn("tar", ["-czf", "-", "--exclude", "node_modules", "-C", staging, ".", ...(folders.length ? ["-C", config.dataDir, ...folders] : [])], { stdio: ["ignore", "pipe", "pipe"] });
  let problems = "";
  tar.stderr.on("data", (chunk: Buffer) => (problems = (problems + chunk).slice(-2000)));
  const ended = new Promise<number | null>((done, fail) => tar.once("error", fail).once("close", done));
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  const encrypted = await encrypter.encrypt(Readable.toWeb(tar.stdout) as ReadableStream<Uint8Array> as never);
  await pipeline(Readable.fromWeb(encrypted as never), createWriteStream(file, { mode: 0o600 }));
  const code = await ended;
  // GNU tar answers 1 when a file changed while it was read, which a working bot can cause.
  if (code !== 0 && !(code === 1 && /changed as we read it|file removed before/i.test(problems))) throw new Error(`Packing failed: ${problems.trim().split("\n").at(-1) ?? code}`);
  return file;
}

export function createBackups(ops: Ops, db: Database, vault: Vault): Backups {
  db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const readRow = db.prepare("SELECT value FROM settings WHERE key = 'backup_status'");
  const saveRow = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('backup_status', ?)");
  type Saved = Pick<BackupStatus, "lastAt" | "lastSize" | "lastError"> & { triedOn: string | null };
  const blank: Saved = { lastAt: null, lastSize: null, lastError: null, triedOn: null };
  const saved = () => ({ ...blank, ...(JSON.parse((readRow.get() as { value: string } | undefined)?.value ?? "{}") as Partial<Saved>) });
  const save = (patch: Partial<Saved>) => saveRow.run(JSON.stringify({ ...saved(), ...patch }));
  const today = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: ops.snap().workspace.profile.timeZone });
  let running: Promise<void> | null = null;

  async function backUp() {
    const fields = vault.get(VAULT_ID);
    if (!fields) throw new Error("There is nowhere to keep backups yet.");
    save({ triedOn: today() });
    const folder = await mkdtemp(join(tmpdir(), "agentic-ops-backup-"));
    try {
      const file = await pack(db, fields.recipient ?? "", folder);
      const { size } = await stat(file);
      const place = placeOf(fields);
      const arrived = await place.save(file);
      if (arrived !== size) throw new Error(`Only ${arrived} of ${size} bytes arrived.`);
      await place.prune();
      save({ lastAt: nowIso(), lastSize: size, lastError: null });
    } catch (error) {
      const message = short((error as Error).message || "It failed without a reason.", 300);
      if (saved().lastError === null) ops.eventMessage(DIRECTOR_ID, `The backup did not work: ${message}`, "warn");
      ops.record("safety", "Server", null, null, `The backup failed: ${message}`);
      save({ lastError: message });
      throw error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  function run(): Promise<void> {
    running ??= backUp().finally(() => (running = null));
    return running;
  }

  return {
    status() {
      const fields = vault.get(VAULT_ID);
      const { lastAt, lastSize, lastError } = saved();
      return { target: fields ? labelOf(fields) : null, lastAt, lastSize, lastError, running: running !== null };
    },
    async set(given) {
      const fields = Object.fromEntries(Object.entries(given).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value)) as Fields;
      if (fields.folder) {
        if (!isAbsolute(fields.folder)) throw new Error("Give the folder's full path, starting with /.");
        if (`${resolve(fields.folder)}/`.startsWith(`${resolve(config.dataDir)}/`)) throw new Error("Keep backups outside the data folder, or they are lost with it.");
      } else if (!fields.bucket || !fields.accessKey || !fields.secretKey) throw new Error("The bucket and both keys are needed.");
      if (fields.endpoint && !URL.canParse(fields.endpoint)) throw new Error("The address looks like https://nyc3.digitaloceanspaces.com.");
      const identity = await generateX25519Identity();
      const before = vault.get(VAULT_ID);
      vault.put(VAULT_ID, { ...fields, recipient: await identityToRecipient(identity) });
      try {
        await running?.catch(() => {});
        await run();
      } catch (error) {
        if (before) vault.put(VAULT_ID, before);
        else vault.remove(VAULT_ID);
        throw error;
      }
      ops.record("safety", "You", null, null, `Set nightly backups to ${labelOf(fields)}`);
      return identity;
    },
    clear() {
      vault.remove(VAULT_ID);
      save(blank);
      ops.record("safety", "You", null, null, "Turned off nightly backups");
    },
    run,
    runWhenDue(now) {
      if (running || !vault.get(VAULT_ID)) return;
      const clock = now.toLocaleTimeString("en-GB", { timeZone: ops.snap().workspace.profile.timeZone, hour: "2-digit", minute: "2-digit" });
      if (saved().triedOn === today(now) || clock < HOUR) return;
      run().catch((error) => console.error("The backup failed:", error));
    },
  };
}
