import { isAbsolute, join, relative, sep } from "node:path";

/** Where keys, passwords and browser sign-ins are kept, below the home folder. */
const PRIVATE = [".ssh", ".aws", ".azure", ".config", ".docker", ".gnupg", ".kube", ".mozilla", ".password-store", ".local/share/keyrings", "Library/Application Support", "Library/Cookies", "Library/Keychains", "Library/Safari", "AppData"];

function holds(outer: string, inner: string) {
  const way = relative(outer, inner);
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/** Why bots should not get this folder, or null. */
export function unsafe(folder: string, home: string, ownSettings: string): string | null {
  if (holds(folder, home)) return "That folder holds your whole home folder. Pick a folder inside it.";
  if (holds(folder, ownSettings)) return "That folder holds this app's own settings. Pick another one.";
  if (PRIVATE.some((place) => holds(folder, join(home, place)) || holds(join(home, place), folder))) return "Keys, passwords or browser sign-ins are kept in that folder. Pick another one.";
  return null;
}
