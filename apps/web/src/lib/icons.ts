import {
  Calendar,
  Cloud,
  Folder,
  Github,
  Globe,
  Hash,
  icons,
  Landmark,
  type LucideIcon,
  Mail,
  MessageSquare,
  PiggyBank,
  Plug,
  Send,
  Server,
  Sparkles,
  Tent,
  Triangle,
} from "lucide-react";
import type { ConnectionKind } from "@agentic-ops/shared";

const kebab = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .replace(/([a-zA-Z])([0-9])/g, "$1-$2")
    .toLowerCase();

const BY_NAME = new Map<string, LucideIcon>(Object.entries(icons).map(([name, icon]) => [kebab(name), icon]));

/** Every Lucide icon name, kebab case, as stored on a bot. */
export const ICON_NAMES = [...BY_NAME.keys()].sort();

/** A bot's icon by its Lucide name. Unknown names fall back to sparkles. */
export const iconFor = (name: string): LucideIcon => BY_NAME.get(name) ?? Sparkles;

/** Shown before the owner types anything in an icon picker. */
export const SUGGESTED_ICONS = [
  "sparkles",
  "compass",
  "code-xml",
  "pen-line",
  "search",
  "wallet",
  "calendar",
  "megaphone",
  "flask-conical",
  "gamepad-2",
  "shield-check",
  "chart-column",
  "message-square",
  "wrench",
  "mail",
  "plane",
  "house",
  "heart-pulse",
  "graduation-cap",
  "briefcase",
  "camera",
  "music",
  "palette",
  "shopping-cart",
  "utensils",
  "dumbbell",
  "leaf",
  "wine",
  "book-open",
  "globe",
  "rocket",
  "bot",
].filter((name) => BY_NAME.has(name));

export const CONNECTION_ICONS: Record<ConnectionKind, LucideIcon> = {
  gmail: Mail,
  calendar: Calendar,
  imap: Mail,
  github: Github,
  drive: Folder,
  slack: Hash,
  discord: MessageSquare,
  vercel: Triangle,
  cloudflare: Cloud,
  digitalocean: Server,
  porkbun: PiggyBank,
  resend: Send,
  basecamp: Tent,
  bank: Landmark,
  browser: Globe,
  mcp: Plug,
};
