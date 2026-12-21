# Agentic Ops

An operations platform where a Director keeps bots working on many projects at
once, alongside permanent agents. `docs/SOW.md` is the spec.

Early build: sign-in, the server, saved state and the sandboxes are real. The
bots that work in them come next.

## Layout

- `apps/web`: the UI. React 19, Vite, Tailwind v4, Radix, TanStack Query, Zustand
- `apps/server`: the server. Node, Hono, SQLite, better-auth, and the driver
  that runs the sandboxes
- `packages/shared`: the contract. Zod schemas, the event stream, the reducer,
  the backend interface and the socket frames
- `packages/mock`: sample data and a scripted backend, so the UI runs with no
  server
- `infra/sandbox`: the sandbox image, a Linux desktop with one screen per chat
- `infra/droplet`: sets up a Debian 13 Droplet with Docker, gVisor and the
  firewall that fences sandboxes in

## Develop

```sh
pnpm install
pnpm sandbox:build   # needs Docker running; repeat after changing infra/sandbox
pnpm dev             # server on 8787, app on http://localhost:5173
pnpm dev:mock        # the app alone, on sample data
pnpm typecheck
```

Use `localhost`, not `127.0.0.1`: the server refuses other origins. Data lives
in `data/`.

Sandboxes use Docker's own runtime unless `SANDBOX_RUNTIME=runsc` is set, which
runs them under gVisor and needs Linux. `SANDBOX_MEMORY` and `SANDBOX_CPUS` set
the limits for each one. A running sandbox keeps its old image and limits until
it is stopped.

## License

Apache 2.0. See `LICENSE`.
