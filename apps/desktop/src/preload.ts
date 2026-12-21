import { contextBridge, ipcRenderer } from "electron";

/** All that a page can ask of this computer. main.ts checks which page is asking. */
contextBridge.exposeInMainWorld("desktop", {
  platform: process.platform,
  signIn: () => ipcRenderer.invoke("sign-in"),
  linkFolder: (projectId: string) => ipcRenderer.invoke("link-folder", projectId),
  shareFolder: (agentId: string) => ipcRenderer.invoke("share-folder", agentId),
  findModels: () => ipcRenderer.invoke("find-models"),
  shareModel: (port: number) => ipcRenderer.invoke("share-model", port),
  catchCallback: (provider: string, link: string) => ipcRenderer.invoke("catch-callback", { provider, link }),
  updates: (ask?: string) => ipcRenderer.invoke("updates", ask),
  onStep(listener: (text: string | null) => void) {
    const read = (_event: unknown, text: string | null) => listener(text);
    ipcRenderer.on("step", read);
    return () => void ipcRenderer.off("step", read);
  },
  /** For the page that asks for the server's address. */
  server: () => ipcRenderer.invoke("server"),
  setServer: (address: string) => ipcRenderer.invoke("set-server", address),
});
