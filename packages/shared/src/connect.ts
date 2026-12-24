import type { ConnectionKind } from "./model";

export interface ConnectField {
  name: string;
  label: string;
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
}

export interface ConnectForm {
  /** What the owner has to get first, and where. */
  help: string;
  link?: string;
  fields: ConnectField[];
  /** Set where the owner can sign in, in place of filling this in. What the sign-in page will ask of them. */
  login?: string;
  /** What the other way is called next to a login. */
  other?: string;
}

/** Services that only know apps somebody made there. The owner makes one for their copy, once. */
export type OwnClient = "github" | "google" | "slack";

/** What that takes, where a click is not enough. */
export interface ClientSetup {
  name: "google" | "slack";
  /** Where the service sends the owner back to. */
  returnTo: string;
  /** The page that makes it. */
  create: string;
  /** The page that switches on what it uses. */
  enable?: string;
}

const token = (label: string, placeholder?: string): ConnectField => ({ name: "token", label, secret: true, placeholder });

/** What it takes to connect each kind. One that is missing here cannot be connected yet. */
export const CONNECT_FORMS: Partial<Record<ConnectionKind, ConnectForm>> = {
  gmail: {
    login: "Bots can read the whole mailbox.",
    other: "Use an app password",
    help: "Uses an app password, which Google offers once two-step verification is on.",
    link: "https://myaccount.google.com/apppasswords",
    fields: [
      { name: "address", label: "Email address", placeholder: "you@gmail.com" },
      { name: "password", label: "App password", secret: true },
    ],
  },
  imap: {
    help: "Most mail services ask for an app password here, not your usual one. The servers are listed in their help pages.",
    fields: [
      { name: "address", label: "Email address" },
      { name: "password", label: "App password", secret: true },
      { name: "imapHost", label: "Incoming server (IMAP)", placeholder: "imap.example.com" },
      { name: "smtpHost", label: "Outgoing server (SMTP)", placeholder: "smtp.example.com" },
    ],
  },
  calendar: {
    login: "Bots can see events but not change them.",
    other: "Use an iCal address",
    help: "Paste the calendar's private address in iCal format. In Google Calendar it is under the calendar's settings, Integrate calendar. Bots can see events but not change them.",
    fields: [{ name: "url", label: "Private iCal address", secret: true, placeholder: "https://calendar.google.com/calendar/ical/..." }],
  },
  github: {
    login: "There you choose which repositories bots may use.",
    help: "Use a fine-grained token for the repositories bots may work on, with read and write access to contents and pull requests.",
    link: "https://github.com/settings/personal-access-tokens/new",
    fields: [token("Access token", "github_pat_...")],
  },
  slack: {
    login: "Then invite Agentic Ops to the channels bots may use.",
    help: "Create a Slack app, give its bot channels:history, channels:read and chat:write, install it and copy the bot token.",
    link: "https://api.slack.com/apps",
    fields: [token("Bot token", "xoxb-...")],
  },
  discord: {
    help: "Create an application, add a bot to your server and copy its token.",
    link: "https://discord.com/developers/applications",
    fields: [token("Bot token")],
  },
  vercel: {
    login: "Bots get the tools Vercel offers for this. A token gives them its whole API.",
    help: "Create a token with the scope of the team bots may use.",
    link: "https://vercel.com/account/settings/tokens",
    fields: [token("Access token")],
  },
  cloudflare: {
    login: "On Cloudflare's page you choose what bots may see and change.",
    help: "Create a token with only the permissions bots need.",
    link: "https://dash.cloudflare.com/profile/api-tokens",
    fields: [token("API token")],
  },
  drive: {
    login: "It covers your whole Drive. A service account sees only folders you share with it.",
    other: "Use a service account",
    help: "In a Google Cloud project, turn on the Drive, Sheets and Docs APIs, create a service account and give it a JSON key. Then share the folders bots may use with the service account's address. Bots see nothing else in your Drive.",
    link: "https://console.cloud.google.com/iam-admin/serviceaccounts",
    fields: [{ name: "key", label: "Everything in the key's .json file", secret: true, placeholder: '{"type": "service_account", ...}' }],
  },
  bank: {
    help: "Link your banks at SimpleFIN Bridge, a small paid service that can read accounts and never move money, and paste the token it gives you. A token works once.",
    link: "https://beta-bridge.simplefin.org/simplefin/create",
    fields: [token("SimpleFIN token")],
  },
  digitalocean: {
    login: "On DigitalOcean's page you choose the team, and under Manage permissions what bots may do.",
    help: "Create a token with only the scopes bots need.",
    link: "https://cloud.digitalocean.com/account/api/tokens",
    fields: [token("API token")],
  },
  porkbun: {
    login: "It covers your whole Porkbun account.",
    help: "Create an API key. API access also has to be on for each domain bots may work with, under its details.",
    link: "https://porkbun.com/account/api",
    fields: [
      { name: "key", label: "API key", secret: true, placeholder: "pk1_..." },
      { name: "token", label: "Secret key", secret: true, placeholder: "sk1_..." },
    ],
  },
  resend: {
    login: "It gives full access. For sending only, use an API key instead.",
    help: "Create an API key. One with sending access only is enough for sending.",
    link: "https://resend.com/api-keys",
    fields: [token("API key", "re_...")],
  },
  basecamp: {
    help: "Use a token from your Basecamp. Tools that change something ask you first.",
    fields: [{ name: "url", label: "Address of your Basecamp", placeholder: "https://basecamp.example.com" }, token("Token")],
  },
  mcp: {
    login: "Works with tool servers that have a sign-in page.",
    help: "Any MCP server this server can reach over HTTPS. Tools that change something ask you first.",
    fields: [
      { name: "name", label: "Name", placeholder: "Contentful" },
      { name: "url", label: "Address", placeholder: "https://example.com/mcp" },
      { name: "token", label: "Token, if it needs one", secret: true, optional: true },
    ],
  },
};
