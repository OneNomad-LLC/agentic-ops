import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { hasOwner, sameOrigin } from "./auth";
import { config } from "./config";
import { canEmailReset, RESET_COMMAND } from "./password-reset";
import { FIRST_OWNER, setupCodeFits } from "./setup-code";

/** Tells the sign-in page what to show, and lets the holder of the setup link create the owner. */
export function createSetupRoutes() {
  const routes = new Hono();
  routes.get("/", (c) => {
    const needsOwner = !hasOwner();
    return c.json({
      needsOwner,
      resetByEmail: canEmailReset(),
      resetCommand: RESET_COMMAND,
      locked: needsOwner && !setupCodeFits(getCookie(c, FIRST_OWNER)),
      providers: { google: config.google !== null, github: config.github !== null, apple: config.apple !== null },
    });
  });
  routes.post("/", async (c) => {
    if (!sameOrigin(c.req.header("origin"))) return c.json({ error: "Forbidden" }, 403);
    const { code } = (await c.req.json().catch(() => ({}))) as { code?: unknown };
    if (typeof code !== "string" || !setupCodeFits(code)) return c.json({ error: "That setup link is not valid for this server." }, 403);
    // Kept in a cookie, so it is still there after a round trip to Google, GitHub or Apple.
    setCookie(c, FIRST_OWNER, code, { httpOnly: true, sameSite: "Lax", secure: config.publicUrl.startsWith("https:"), path: "/", maxAge: 3600 });
    return c.json({ ok: true });
  });
  return routes;
}
