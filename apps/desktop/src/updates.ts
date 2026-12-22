import { app } from "electron";
import { autoUpdater } from "electron-updater";
import { isNewer, type UpdateStatus } from "@agentic-ops/shared";
import { repository } from "../package.json";

const CHECK_EVERY_MS = 6 * 3_600_000;

interface Options {
  auto(): boolean;
  setAuto(on: boolean): void;
  /** Called just before the app is closed to be replaced. */
  leave(): Promise<void>;
  /** It was not replaced after all. */
  stay(): void;
}

/** New versions of this app, from the same releases as the server's. The packages are checked against the release's own list. */
export function createUpdater({ auto, setAuto, leave, stay }: Options) {
  const can = app.isPackaged;
  let newer: UpdateStatus["newer"] = null;
  let state: UpdateStatus["state"] = "idle";
  let problem: string | null = null;
  let checkedAt: string | null = null;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = auto();
  autoUpdater.logger = null;
  let percent = 0;
  autoUpdater.on("download-progress", (now) => (percent = Math.round(now.percent)));
  let leaving = false;
  function fail(error: Error) {
    state = "failed";
    const unsigned = process.platform === "darwin" && /signature|code sign|code has no resources|code failed/i.test(error.message);
    problem = unsigned ? "This copy of the app is not signed, so macOS does not let it replace itself. Download the new one from its page." : "The new version could not be installed. You can download it from its page.";
    if (leaving) stay();
    leaving = false;
  }
  // macOS checks the new app only once the old one is about to go. Any other error reaches whoever asked.
  autoUpdater.on("error", (error) => state === "ready" && fail(error));

  const status = (): UpdateStatus => ({ current: app.getVersion(), newer, state, ...(state === "installing" && { progress: { label: `Downloading, ${percent}%`, done: percent, total: 100 } }), problem, checkedAt, auto: auto(), canInstall: can });

  async function check(): Promise<UpdateStatus> {
    if (!can || state === "installing" || state === "ready") return status();
    try {
      const version = (await autoUpdater.checkForUpdates())?.updateInfo.version;
      newer = version && isNewer(version, app.getVersion()) ? { version, link: `https://github.com/${repository.replace("github:", "")}/releases/tag/v${version}` } : null;
      state = "idle";
      problem = null;
      checkedAt = new Date().toISOString();
    } catch (error) {
      // GitHub answers this way for a place with no release yet too.
      problem = /\b404\b|No published versions/i.test((error as Error).message) ? "There is no published version yet, or the page it is on is private." : "New versions could not be looked up.";
    }
    return status();
  }

  /** Fetches the new version. With `restart` the app closes and opens again as the new one, or else that waits for the next start. */
  async function install(restart: boolean): Promise<UpdateStatus> {
    if (!newer || state === "installing") return status();
    try {
      if (state !== "ready") {
        state = "installing";
        percent = 0;
        await autoUpdater.downloadUpdate();
        state = "ready";
        problem = null;
      }
      if (restart) {
        leaving = true;
        await leave();
        autoUpdater.quitAndInstall(true, true);
      }
    } catch (error) {
      fail(error as Error);
    }
    return status();
  }

  async function look() {
    await check();
    if (auto() && newer && state === "idle") await install(false);
  }
  if (can) {
    void look();
    setInterval(() => void look(), CHECK_EVERY_MS);
  }

  return {
    /** What the page may ask for. */
    async answer(given: unknown): Promise<UpdateStatus> {
      if (given === "check") return check();
      if (given === "install") void install(true);
      if (given === "auto-on" || given === "auto-off") {
        setAuto(given === "auto-on");
        autoUpdater.autoInstallOnAppQuit = auto();
        if (auto()) void look();
      }
      return status();
    },
  };
}
