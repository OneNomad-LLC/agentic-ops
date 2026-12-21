import { desktop } from "./desktop";

/** Claude Code and Codex are only sent back to on the machine they run on, or where the desktop app stands in for it. */
const sameMachine = ["localhost", "127.0.0.1"].includes(window.location.hostname);

/** Whether an approval page can send the owner back by itself, so that no code has to be carried over. */
export const returnsByItself = sameMachine || Boolean(desktop?.catchCallback);

/** Gets ready for the owner to come back from this page. False if they cannot. */
export async function awaitReturn(provider: "claude" | "codex", link: string): Promise<boolean> {
  return sameMachine || ((await desktop?.catchCallback?.(provider, link)) ?? false);
}

/** Opens a page whose address is not known yet. Browsers block windows that are not opened at the click itself. */
export function openLater() {
  const page = window.open("", "_blank");
  if (page) page.opener = null;
  return {
    go(link: string) {
      if (page) page.location.href = link;
      else window.open(link, "_blank", "noopener");
    },
    close: () => page?.close(),
  };
}
