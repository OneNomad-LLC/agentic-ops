import { aiProviderKinds, connectionKinds } from "@agentic-ops/shared";
import { Hono } from "hono";
import { html } from "hono/html";
import { z } from "zod";
import { requireOwner } from "../auth";
import { nid, nowIso, type Ops } from "../ops";
import type { Vault } from "../vault";
import type { Providers } from "../providers";
import type { Accounts } from "./accounts";

const connectBody = z.object({ kind: z.enum(connectionKinds), fields: z.record(z.string().max(40), z.string().max(8000)), replaceId: z.string().max(100).optional() });
const providerBody = z.object({ kind: z.enum(aiProviderKinds), fields: z.record(z.string().max(40), z.string().max(8000)) });
const secretBody = z.object({
  projectId: z.string().max(100),
  service: z.string().trim().toLowerCase().transform((site) => site.replace(/^https?:\/\//, "").replace(/\/.*$/, "")).pipe(z.string().regex(/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/)),
  label: z.string().trim().min(1).max(80),
  value: z.string().min(1).max(8000),
});

/** Passwords and keys come in here and not over the socket, so they are in no event and no saved call. */
export function createConnectionRoutes(ops: Ops, accounts: Accounts, vault: Vault, providers: Providers, recheck: () => void) {
  const routes = new Hono();
  routes.use(requireOwner);

  routes.post("/", async (c) => {
    const body = connectBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Those details could not be read." }, 400);
    try {
      const connection = await accounts.connect(body.data.kind, body.data.fields, body.data.replaceId);
      return c.json({ id: connection.id });
    } catch (error) {
      return c.json({ error: (error as Error).message }, 422);
    }
  });

  routes.post("/login", async (c) => {
    const body = connectBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Those details could not be read." }, 400);
    try {
      return c.json(await accounts.signIn(body.data.kind, body.data.fields, body.data.replaceId));
    } catch (error) {
      return c.json({ error: (error as Error).message }, 422);
    }
  });
  routes.get("/login/:id", (c) => c.json(accounts.logins.state(c.req.param("id"))));
  routes.delete("/login/:id", (c) => {
    accounts.logins.cancel(c.req.param("id"));
    return c.json({ ok: true });
  });

  routes.delete("/:id", (c) => {
    accounts.remove(c.req.param("id"));
    return c.json({ ok: true });
  });

  routes.post("/secrets", async (c) => {
    const body = secretBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Give the site it is for, such as api.example.com, a label and the value." }, 400);
    const { projectId, service, label, value } = body.data;
    const project = ops.projectById(projectId);
    if (!project) return c.json({ error: "That project no longer exists." }, 404);
    if (project.secrets.some((entry) => entry.label.toLowerCase() === label.toLowerCase())) return c.json({ error: "This project already has a secret with that label." }, 422);
    const secret = { id: nid("sec"), service, label, addedAt: nowIso() };
    vault.put(secret.id, { value });
    ops.emit({ type: "project_upsert", project: { ...project, secrets: [...project.secrets, secret] } });
    ops.record("safety", "You", projectId, null, `Added the ${service} secret ${label} to ${project.name}`);
    return c.json({ id: secret.id });
  });

  const models = new Hono();
  models.use(requireOwner);
  models.post("/", async (c) => {
    const body = providerBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Those details could not be read." }, 400);
    try {
      const provider = await providers.connect(body.data.kind, body.data.fields);
      recheck();
      return c.json({ id: provider.id });
    } catch (error) {
      return c.json({ error: (error as Error).message }, 422);
    }
  });
  models.delete("/:id", (c) => {
    providers.remove(c.req.param("id"));
    return c.json({ ok: true });
  });

  // Open to all, because the desktop app has the owner sign in in a browser that has no session here.
  const back = new Hono();
  back.get("/", async (c) => {
    const problem = await accounts.logins.finish(c.req.query());
    const [title, text] = problem ? ["That did not work", problem] : ["You are signed in", "You can close this page and go back to Agentic Ops."];
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cache-Control", "no-store");
    return c.html(html`<!doctype html><meta charset="utf-8" /><meta name="viewport" content="width=device-width" /><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:8px;padding:24px;text-align:center;font:15px/1.5 system-ui,sans-serif;background:#141517;color:#ececee}h1{margin:0;font-size:19px}p{margin:0;max-width:46ch;color:#a3a3ab}</style><h1>${title}</h1><p>${text}</p>`, problem ? 400 : 200);
  });

  return { routes, models, back };
}
