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
  providers: Record<SocialProvider, boolean>;
}

export async function loadSetup(): Promise<Setup> {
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
