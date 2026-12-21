import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";

export const authClient = createAuthClient({
  plugins: [twoFactorClient(), passkeyClient()],
});

export type SocialProvider = "google" | "github" | "apple";

export const PROVIDER_LABEL: Record<SocialProvider, string> = { google: "Google", github: "GitHub", apple: "Apple" };

export interface Setup {
  needsOwner: boolean;
  /** Nobody can create the owner until the setup link has been opened. */
  locked: boolean;
  /** Whether a mailbox is connected that can send a link for a forgotten password. */
  resetByEmail: boolean;
  /** What prints such a link on the server. */
  resetCommand: string;
  providers: Record<SocialProvider, boolean>;
}

/** The code from a link for a forgotten password, taken out of the address bar. */
export const resetToken = ((): string | null => {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("reset");
  if (token) window.history.replaceState(null, "", window.location.pathname);
  return token;
})();

/** Hands in the code from a setup link once, and takes it out of the address bar. */
async function openSetupLink() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("setup");
  if (!code) return;
  url.searchParams.delete("setup");
  window.history.replaceState(null, "", url);
  await fetch("/api/setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
}

export async function loadSetup(): Promise<Setup> {
  await openSetupLink();
  const response = await fetch("/api/setup");
  if (!response.ok) throw new Error(`Setup check failed (${response.status})`);
  return response.json();
}

export const enabledProviders = (setup: Setup) =>
  (Object.keys(PROVIDER_LABEL) as SocialProvider[]).filter((provider) => setup.providers[provider]);

/** A failed round trip to Google, GitHub or Apple comes back as ?error=code. */
export function redirectError(): string | null {
  const code = new URLSearchParams(window.location.search).get("error");
  return code && `Sign-in failed: ${code.replace(/_/g, " ").toLowerCase()}.`;
}
