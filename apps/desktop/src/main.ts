import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createDockerDriver } from "@agentic-ops/sandbox";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, powerMonitor, session, shell, Tray, type IpcMainInvokeEvent } from "electron";
import { catchCallback } from "./callback";
import { machineName, startMachine, type Machine } from "./machine";
import { findModels } from "./models";
import { dockerRuns, findDocker, imageName, prepareImage } from "./sandbox-image";
import { openSettings } from "./settings";
import { unsafe } from "./unsafe";
import { createUpdater } from "./updates";

const SCHEME = "agentic-ops";
const DOCKER_HELP = "https://docs.docker.com/get-started/get-docker/";

if (process.env.AGENTIC_OPS_DATA) app.setPath("userData", process.env.AGENTIC_OPS_DATA);
if (!app.requestSingleInstanceLock()) app.exit();
if (app.isPackaged) app.setAsDefaultProtocolClient(SCHEME);

const files = app.isPackaged ? process.resourcesPath : join(__dirname, "../../..");
const imageFolder = app.isPackaged ? join(files, "sandbox") : join(files, "infra/sandbox");
const connectPage = join(__dirname, "../assets/connect.html");
const hidden = process.env.AGENTIC_OPS_HIDDEN === "1";

let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let machine: Machine | null = null;
let online = false;
let status = "Not connected";
let quitting = false;
/** The secret behind a sign-in that is waiting for the browser. */
let verifier: string | null = null;

findDocker();
const settings = openSettings(join(app.getPath("userData"), "settings.json"));
const step = (text: string | null) => window?.webContents.send("step", text);

// ---------- this computer ----------

const image = imageName(imageFolder);
// Docker on a Mac only shares folders in the owner's home, and the app is not in it.
const resolvConf = join(app.getPath("userData"), "resolv.conf");

async function cookieFor(server: string) {
  const cookies = await session.defaultSession.cookies.get({ url: server });
  return cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
}

/** Says in the menu bar what is going on. */
function report(text: string): false {
  status = text;
  refreshTray();
  return false;
}

function offerComputer() {
  const { server } = settings;
  if (!server || machine) return;
  copyFileSync(join(imageFolder, "resolv.conf"), resolvConf);
  machine = startMachine({
    server,
    id: settings.machineId,
    folders: settings.foldersOf(server),
    driver: createDockerDriver({ image, runtime: null, memory: "3g", cpus: "2", resolvConf }),
    cookie: () => cookieFor(server),
    modelPorts: () => settings.portsOf(server),
    // A new version of the app may bring a new image, which is built before any project here carries on.
    async ready() {
      if (!(await dockerRuns())) return report("Waiting for Docker to start");
      await prepareImage(imageFolder, image, (text) => void report(text));
      return true;
    },
    onState(state) {
      online = state;
      report(state ? "Connected" : "The server is out of reach");
    },
  });
}

type Linked = { folder?: string; error?: string };

/** Asks for a folder, then links it. The page only says what it is for: the owner picks and allows in this app's own windows. */
async function pickFolder(ask: { title: string; message: string }, link: (machine: Machine, folder: string) => Promise<boolean>): Promise<Linked> {
  if (!window) return {};
  if (!(await dockerRuns())) {
    const { response } = await dialog.showMessageBox(window, {
      message: "Docker is needed to link a folder",
      detail: "Bots work in a separate Linux computer that Docker runs here, so they see the linked folder and nothing else of yours. Install Docker and start it, then try again.",
      buttons: ["Get Docker", "Not now"],
      cancelId: 1,
    });
    if (response === 0) void shell.openExternal(DOCKER_HELP);
    return {};
  }
  if (!machine || !online) return { error: "This computer is not connected yet. Try again in a moment." };
  const picked = process.env.AGENTIC_OPS_TEST_FOLDER
    ? { filePaths: [process.env.AGENTIC_OPS_TEST_FOLDER] }
    : await dialog.showOpenDialog(window, { ...ask, properties: ["openDirectory", "createDirectory"], buttonLabel: "Link" });
  if (!picked.filePaths[0]) return {};
  try {
    // The real place, so that a link to a folder cannot stand in for it.
    const folder = realpathSync(picked.filePaths[0]);
    const reason = unsafe(folder, realpathSync(homedir()), realpathSync(app.getPath("userData")));
    if (reason) return { error: reason };
    return (await link(machine, folder)) ? { folder } : {};
  } catch (error) {
    return { error: (error as Error).message };
  } finally {
    step(null);
  }
}

async function prepare() {
  step("Setting up its computer. The first time takes a few minutes");
  await prepareImage(imageFolder, image, step);
  step(process.platform === "darwin" ? "Opening the folder. If your Mac asks whether Docker may use it, choose Allow" : "Opening the folder");
}

async function linkFolder(projectId: unknown): Promise<Linked> {
  if (typeof projectId !== "string") return {};
  return pickFolder({ title: "Pick the project's folder", message: "Bots in this project will be able to read and change everything in it." }, async (computer, folder) => {
    const { response } = process.env.AGENTIC_OPS_TEST_FOLDER
      ? { response: 0 }
      : await dialog.showMessageBox(window!, {
          message: `Where may bots run commands for ${basename(folder)}?`,
          detail: `${folder}\n\nIn a Linux computer: Docker runs it here, and it sees this folder and nothing else of yours.\n\nOn this computer too: bots can also build and test with your own programs and graphics card. Those commands run as you, without asking each time. They can reach everything you can, not only this folder, and Agentic Ops cannot undo them.`,
          buttons: ["In a Linux computer", "On this computer too", "Cancel"],
          defaultId: 0,
          cancelId: 2,
          noLink: true,
        });
    if (response === 2) return false;
    await prepare();
    await computer.link(projectId, folder, response === 1);
    return true;
  });
}

async function shareFolder(agentId: unknown): Promise<Linked> {
  if (typeof agentId !== "string") return {};
  return pickFolder({ title: "Pick a folder for this agent", message: "Next you choose whether the agent may change what is in it." }, async (computer, folder) => {
    const { response } = process.env.AGENTIC_OPS_TEST_FOLDER
      ? { response: 0 }
      : await dialog.showMessageBox(window!, {
          message: `What may the agent do in ${basename(folder)}?`,
          detail: `${folder}\n\nIt sees everything in this folder and nothing else on this computer. What it changes or deletes there cannot be undone from Agentic Ops.`,
          buttons: ["Read only", "Read and change", "Cancel"],
          defaultId: 0,
          cancelId: 2,
        });
    if (response === 2) return false;
    await prepare();
    await computer.share(agentId, folder, response === 0);
    return true;
  });
}

/** Lets bots use a model server that runs here, such as Ollama. The owner is asked by this app, not by the page. */
async function shareModel(given: unknown): Promise<{ machine?: string; error?: string }> {
  const port = Number(given);
  if (!window || !settings.server || !Number.isInteger(port) || port < 1 || port > 65535) return { error: "That address has no port that can be shared." };
  if (!machine || !online) return { error: "This computer is not connected yet. Try again in a moment." };
  if (!settings.portsOf(settings.server).includes(port)) {
    const { response } = await dialog.showMessageBox(window, {
      message: `Let your server use port ${port} of this computer?`,
      detail: `Bots on ${new URL(settings.server).host} will be able to use the model server that answers there, while this app is open.`,
      buttons: ["Allow", "Not now"],
      cancelId: 1,
    });
    if (response !== 0) return {};
    settings.sharePort(settings.server, port);
  }
  return { machine: machine.id };
}

// ---------- the server ----------

async function setServer(given: unknown): Promise<{ error?: string }> {
  const text = String(given).trim();
  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return { error: "That does not look like an address." };
  const { origin, protocol, hostname } = new URL(address);
  if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(hostname)) return { error: "The address has to start with https://, so that nobody can listen in." };
  const reply = await session.defaultSession.fetch(`${origin}/api/health`).catch(() => null);
  const body = (await reply?.json().catch(() => null)) as { ok?: boolean } | null | undefined;
  if (!body?.ok) return { error: "Agentic Ops did not answer at that address." };
  await machine?.close();
  machine = null;
  settings.setServer(origin);
  offerComputer();
  await window?.loadURL(origin);
  return {};
}

function signIn() {
  if (!settings.server) return;
  verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  openOutside(`${settings.server}/?desktop=${challenge}`);
}

/** The browser sends the owner back with agentic-ops://sign-in?code=... */
async function openLink(link: string) {
  if (!URL.canParse(link)) return;
  const url = new URL(link);
  const { server } = settings;
  const code = url.searchParams.get("code");
  show();
  if (url.protocol !== `${SCHEME}:` || url.hostname !== "sign-in" || !code || !verifier || !server) return;
  const body = JSON.stringify({ code, verifier });
  verifier = null;
  const reply = await session.defaultSession.fetch(`${server}/api/auth/desktop/claim`, { method: "POST", headers: { "content-type": "application/json", origin: server }, body }).catch(() => null);
  if (!reply?.ok) return void dialog.showErrorBox("That sign-in did not work", "It may have expired. Start again from the app.");
  machine?.reconnect();
  await window?.loadURL(server);
}

/** Claude and OpenAI send the owner back to this computer, but the program that waits for it is on the server. */
function awaitApproval(given: unknown): Promise<boolean> {
  const { provider, link } = (given ?? {}) as { provider?: unknown; link?: unknown };
  const { server } = settings;
  if (!server || (provider !== "claude" && provider !== "codex") || typeof link !== "string") return Promise.resolve(false);
  return catchCallback(link, async (query) => {
    const reply = await session.defaultSession
      .fetch(`${server}/api/${provider}/callback`, { method: "POST", headers: { "content-type": "application/json", origin: server }, body: JSON.stringify({ query }) })
      .catch(() => null);
    show();
    return reply?.ok ?? false;
  });
}

// ---------- window, menu bar and menu ----------

const isOurs = (address: string) => address.startsWith("file:") || (settings.server !== null && URL.canParse(address) && new URL(address).origin === settings.server);

function openOutside(address: string) {
  if (!/^https?:/i.test(address)) return;
  if (hidden) console.log(`Would open ${address}`);
  else void shell.openExternal(address);
}

function openWindow() {
  window = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: "#141517",
    webPreferences: { preload: join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const { webContents } = window;
  webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  webContents.on("will-navigate", (event, url) => {
    if (isOurs(url)) return;
    event.preventDefault();
    openOutside(url);
  });
  // Only where the page has no menu of its own. A browser would show its own there, but this app has to bring one.
  webContents.on("context-menu", (_event, at) => {
    const { isEditable, editFlags, misspelledWord, dictionarySuggestions, selectionText, linkURL } = at;
    const line = { type: "separator" as const };
    const word = misspelledWord
      ? [
          ...dictionarySuggestions.map((label) => ({ label, click: () => webContents.replaceMisspelling(label) })),
          { label: "Add to Dictionary", click: () => webContents.session.addWordToSpellCheckerDictionary(misspelledWord) },
          line,
        ]
      : [];
    const items = isEditable
      ? [
          ...word,
          { role: "undo" as const, enabled: editFlags.canUndo },
          { role: "redo" as const, enabled: editFlags.canRedo },
          line,
          { role: "cut" as const, enabled: editFlags.canCut },
          { role: "copy" as const, enabled: editFlags.canCopy },
          { role: "paste" as const, enabled: editFlags.canPaste },
          { role: "selectAll" as const },
        ]
      : [
          ...(/^https?:/i.test(linkURL) ? [{ label: "Open Link", click: () => openOutside(linkURL) }, { label: "Copy Link", click: () => clipboard.writeText(linkURL) }] : []),
          ...(selectionText.trim() ? [{ role: "copy" as const }] : []),
        ];
    if (items.length > 0 && window) Menu.buildFromTemplate(items).popup({ window });
  });
  webContents.on("did-fail-load", (_event, code, _text, _url, isMain) => {
    // -3 is a load that another one replaced.
    if (isMain && code !== -3) void window?.loadFile(connectPage, { query: { failed: "1" } });
  });
  window.once("ready-to-show", () => !hidden && window?.show());
  // It stays open out of sight, because notifications come from it.
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    window?.hide();
  });
  if (settings.server) void window.loadURL(settings.server).catch(() => {});
  else void window.loadFile(connectPage);
}

function show() {
  if (hidden) return;
  window?.show();
  window?.focus();
}

function refreshTray() {
  tray?.setToolTip("Agentic Ops");
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: status, enabled: false },
      { type: "separator" },
      { label: "Open Agentic Ops", click: show },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
}

function setMenu() {
  const change = { label: "Change Server…", click: () => (show(), void window?.loadFile(connectPage)) };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin"
        ? [{ label: app.name, submenu: [{ role: "about" as const }, { type: "separator" as const }, change, { type: "separator" as const }, { role: "hide" as const }, { role: "hideOthers" as const }, { type: "separator" as const }, { role: "quit" as const }] }]
        : [{ label: "File", submenu: [change, { role: "quit" as const }] }]),
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
}

const isServer = (address: string) => isOurs(address) && !address.startsWith("file:");
const isOwnPage = (address: string) => address.startsWith("file:");

/** Only the top page may ask for anything, and each request belongs to one kind of page. */
function handle(channel: string, from: (address: string) => boolean, answer: (given: unknown) => unknown) {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, given: unknown) => {
    if (event.senderFrame !== window?.webContents.mainFrame || !from(event.senderFrame?.url ?? "")) throw new Error("Not allowed.");
    return answer(given);
  });
}

app.on("second-instance", (_event, argv) => {
  const link = argv.find((entry) => entry.startsWith(`${SCHEME}://`));
  if (link) void openLink(link);
  else show();
});
app.on("open-url", (event, link) => {
  event.preventDefault();
  void app.whenReady().then(() => openLink(link));
});
app.on("activate", show);
/** Its computers are stopped with it, so they do not go on using memory. From here on its window really closes. */
async function leave() {
  quitting = true;
  const late = new Promise<void>((done) => setTimeout(done, 10_000));
  await Promise.race([machine?.close(), late]).catch(() => {});
}
function stay() {
  quitting = false;
  machine?.reconnect();
  show();
}
app.on("before-quit", (event) => {
  if (quitting) return;
  event.preventDefault();
  void leave().then(() => app.quit());
});

void app.whenReady().then(() => {
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((contents, permission, answer, details) => {
    // The microphone, for dictation. Never the camera.
    const sound = permission === "media" && "mediaTypes" in details && details.mediaTypes?.every((type) => type === "audio");
    answer((sound || ["notifications", "clipboard-sanitized-write", "fullscreen"].includes(permission)) && isOurs(contents.getURL()));
  });
  // Signing in is what it was waiting for.
  defaultSession.cookies.on("changed", (_event, _cookie, _cause, removed) => {
    // Otherwise a crash in the next half minute would sign the owner out.
    void defaultSession.cookies.flushStore();
    if (!removed && !online) machine?.reconnect();
  });
  handle("sign-in", isServer, signIn);
  handle("link-folder", isServer, linkFolder);
  handle("share-folder", isServer, shareFolder);
  handle("share-model", isServer, shareModel);
  handle("find-models", isServer, async () => ({ machine: settings.machineId, name: machineName(), found: await findModels() }));
  handle("catch-callback", isServer, awaitApproval);
  const updater = createUpdater({ auto: () => settings.autoUpdate, setAuto: settings.setAutoUpdate, leave, stay });
  handle("updates", isServer, updater.answer);
  handle("server", isOwnPage, () => settings.server);
  handle("set-server", isOwnPage, setServer);
  setMenu();
  const icon = nativeImage.createFromPath(join(__dirname, "../assets", process.platform === "darwin" ? "trayTemplate.png" : "tray.png"));
  tray = new Tray(icon);
  tray.on("click", () => process.platform !== "darwin" && show());
  refreshTray();
  openWindow();
  offerComputer();
  powerMonitor.on("suspend", () => machine?.rest());
  powerMonitor.on("resume", () => machine?.reconnect());
  const link = process.argv.find((entry) => entry.startsWith(`${SCHEME}://`));
  if (link) void openLink(link);
});
