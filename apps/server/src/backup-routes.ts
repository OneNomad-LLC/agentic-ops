import { Hono } from "hono";
import { z } from "zod";
import { requireOwner } from "./auth";
import type { Backups } from "./backups";

const target = z.partialRecord(z.enum(["folder", "endpoint", "region", "bucket", "accessKey", "secretKey"]), z.string().max(2000));

export function createBackupRoutes(backups: Backups) {
  const routes = new Hono();
  routes.use(requireOwner);
  routes.onError((error, c) => c.json({ error: error.message || "That did not work." }, 422));
  routes.get("/", (c) => c.json(backups.status()));
  routes.post("/", async (c) => {
    const body = target.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Those details could not be read." }, 400);
    const given = Object.fromEntries(Object.entries(body.data).flatMap(([key, value]) => (value ? [[key, value]] : [])));
    return c.json({ recoveryKey: await backups.set(given) });
  });
  routes.post("/run", async (c) => {
    await backups.run();
    return c.json(backups.status());
  });
  routes.delete("/", (c) => {
    backups.clear();
    return c.json(backups.status());
  });
  return routes;
}
