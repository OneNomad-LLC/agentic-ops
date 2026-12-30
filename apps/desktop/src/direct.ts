import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import type { SandboxProcess } from "@agentic-ops/sandbox";

const WINDOWS = process.platform === "win32";
/** How long the last output may take once the command is over. Something it left running can hold the output open. */
const LAST_OUTPUT_MS = 2000;

/** Windows PowerShell would answer 1 for every failure, write in the old code page and mix in its progress bars. */
const powershell = (command: string) => `$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
${command}
if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }`;

function start(folder: string, command: string) {
  if (!WINDOWS) return spawn(process.env.SHELL || "/bin/sh", ["-lc", command], { cwd: folder, detached: true, stdio: "pipe" });
  // RemoteSigned, or npm and other tools that come as scripts would not start. As -EncodedCommand its errors would come as XML.
  const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-Command", powershell(command)];
  return spawn("powershell.exe", args, { cwd: folder, windowsHide: true, stdio: "pipe" });
}

/** Runs a command on this computer itself, as the owner. Whether it may is decided by the caller. Exit code 124 means it ran out of time. */
export function runDirect(folder: string, command: string, seconds: number): SandboxProcess {
  const child = start(folder, command);
  const events = new EventEmitter();
  // Both in one, in the order they come.
  const output = new PassThrough();
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });

  /** With everything it started. */
  function kill() {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (WINDOWS) return void spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    kill();
  }, seconds * 1000);

  let over = false;
  function finish(code: number | null) {
    if (over) return;
    over = true;
    output.end();
    events.emit("close", late ? 124 : code);
  }
  child.once("error", (error) => {
    clearTimeout(timer);
    output.end();
    events.emit("error", error);
  });
  child.once("close", finish);
  child.once("exit", (code) => {
    clearTimeout(timer);
    setTimeout(finish, LAST_OUTPUT_MS, code);
  });
  return { stdin: child.stdin, stdout: output, stderr: Readable.from([]), kill, once: (event: "error" | "close", listener: (value: never) => void) => events.once(event, listener as (value: unknown) => void) };
}
