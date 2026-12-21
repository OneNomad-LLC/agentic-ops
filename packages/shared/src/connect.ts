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
}

const token = (label: string, placeholder?: string): ConnectField => ({ name: "token", label, secret: true, placeholder });

/** What it takes to connect each kind. One that is missing here cannot be connected yet. */
export const CONNECT_FORMS: Partial<Record<ConnectionKind, ConnectForm>> = {
  gmail: {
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
    help: "Paste the calendar's private address in iCal format. In Google Calendar it is under the calendar's settings, Integrate calendar. Bots can see events but not change them.",
    fields: [{ name: "url", label: "Private iCal address", secret: true, placeholder: "https://calendar.google.com/calendar/ical/..." }],
  },
  github: {
    help: "Use a fine-grained token for the repositories bots may work on, with read and write access to contents and pull requests.",
    link: "https://github.com/settings/personal-access-tokens/new",
    fields: [token("Access token", "github_pat_...")],
  },
  slack: {
    help: "Create a Slack app, give its bot channels:history, channels:read and chat:write, install it and copy the bot token.",
    link: "https://api.slack.com/apps",
    fields: [token("Bot token", "xoxb-...")],
  },
  discord: {
    help: "Create an application, add a bot to your server and copy its token.",
    link: "https://discord.com/developers/applications",
    fields: [token("Bot token")],
  },
  vercel: { help: "Create a token with the scope of the team bots may use.", link: "https://vercel.com/account/settings/tokens", fields: [token("Access token")] },
  cloudflare: {
    help: "Create a token with only the permissions bots need.",
    link: "https://dash.cloudflare.com/profile/api-tokens",
    fields: [token("API token")],
  },
  digitalocean: { help: "Create a token with only the scopes bots need.", link: "https://cloud.digitalocean.com/account/api/tokens", fields: [token("API token")] },
  mcp: {
    help: "Any MCP server this server can reach over HTTPS. Tools that change something ask you first.",
    fields: [
      { name: "name", label: "Name", placeholder: "Contentful" },
      { name: "url", label: "Address", placeholder: "https://example.com/mcp" },
      { name: "token", label: "Token, if it needs one", secret: true, optional: true },
    ],
  },
};
