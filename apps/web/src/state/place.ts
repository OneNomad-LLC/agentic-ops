import { AGENT_TABS, CHAT_TABS, DIRECTOR_TABS, PROJECT_TABS, SETTINGS_TABS, useUi, type SettingsTab, type View } from "./ui";

/**
 * Where the owner is, kept in the address after the #, such as #/chat?chatId=c_1&settings=updates. A reload lands on the
 * same page, back and forward work, and the server never sees it.
 */
interface Place {
  view: View;
  settingsTab: SettingsTab | null;
}

const one = <T extends string>(values: readonly T[], value: string | null): T | undefined => values.find((entry) => entry === value);

function viewOf(kind: string, given: URLSearchParams): View {
  const id = (name: string) => given.get(name) || undefined;
  const [chatId, agentId, tab] = [id("chatId"), id("agentId"), given.get("tab")];
  switch (kind) {
    case "new-chat":
      return { kind, projectId: id("projectId") };
    case "projects":
      return { kind, projectId: id("projectId"), tab: one(PROJECT_TABS, tab) };
    case "chat":
      return chatId ? { kind, chatId, tab: one(CHAT_TABS, tab), subchatId: id("subchatId") } : { kind: "director" };
    case "agent":
      return agentId ? { kind, agentId, tab: one(AGENT_TABS, tab) } : { kind: "director" };
    case "inbox":
    case "board":
    case "routines":
    case "search":
      return { kind };
    default:
      return { kind: "director", tab: one(DIRECTOR_TABS, tab) };
  }
}

export function readPlace(hash: string): Place {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const given = new URLSearchParams(query);
  return { view: viewOf(path, given), settingsTab: one(SETTINGS_TABS, given.get("settings")) ?? null };
}

export function writePlace({ view: { kind, ...rest }, settingsTab }: Place): string {
  const said = Object.entries({ ...rest, settings: settingsTab }).filter((entry): entry is [string, string] => Boolean(entry[1]));
  const query = new URLSearchParams(said).toString();
  return kind === "director" && !query ? "" : `#/${kind}${query && `?${query}`}`;
}

/** Keeps the address and the open page the same. */
export function followAddress(): () => void {
  const goThere = () => useUi.setState(readPlace(window.location.hash));
  const here = () => writePlace(readPlace(window.location.hash));
  goThere();
  const stop = useUi.subscribe((now, before) => {
    if (now.view === before.view && now.settingsTab === before.settingsTab) return;
    const next = writePlace(now);
    if (next !== here()) window.history.pushState(null, "", next || window.location.pathname);
  });
  window.addEventListener("popstate", goThere);
  return () => {
    stop();
    window.removeEventListener("popstate", goThere);
  };
}
