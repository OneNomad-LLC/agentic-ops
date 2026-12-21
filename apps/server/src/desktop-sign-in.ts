import { createHash, randomBytes } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

const LIFETIME_MS = 2 * 60_000;

/**
 * Signs the desktop app in through the owner's own browser, where every way of signing in works. The app starts with a
 * challenge, the signed-in owner approves it, and the code that comes back is useless without the secret the app kept.
 */
export function desktopSignIn() {
  const codes = new Map<string, { challenge: string; userId: string; until: number }>();
  return {
    id: "desktop-sign-in",
    endpoints: {
      approveDesktop: createAuthEndpoint(
        "/desktop/approve",
        { method: "POST", body: z.object({ challenge: z.string().regex(/^[\w-]{43}$/) }), use: [sessionMiddleware] },
        async (ctx) => {
          for (const [code, { until }] of codes) if (until < Date.now()) codes.delete(code);
          const code = randomBytes(32).toString("base64url");
          codes.set(code, { challenge: ctx.body.challenge, userId: ctx.context.session.user.id, until: Date.now() + LIFETIME_MS });
          return ctx.json({ code });
        },
      ),
      claimDesktop: createAuthEndpoint("/desktop/claim", { method: "POST", body: z.object({ code: z.string().max(100), verifier: z.string().max(200) }) }, async (ctx) => {
        const entry = codes.get(ctx.body.code);
        codes.delete(ctx.body.code);
        const fits = entry && entry.until > Date.now() && createHash("sha256").update(ctx.body.verifier).digest("base64url") === entry.challenge;
        const user = fits ? await ctx.context.internalAdapter.findUserById(entry.userId) : null;
        if (!user) throw new APIError("FORBIDDEN", { message: "That sign-in has expired. Start again from the app." });
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ ok: true });
      }),
    },
  } satisfies BetterAuthPlugin;
}
