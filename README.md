# Agentic Ops

An operations platform where a Director keeps bots working on many projects at
once, alongside permanent agents. `docs/SOW.md` is the spec.

It runs on your own server, with your own Claude plan or API keys. Bots work
in separate Linux computers, and anything that changes the world outside waits
for your approval.

## Layout

- `apps/web`: the UI. React 19, Vite, Tailwind v4, Radix, TanStack Query, Zustand
- `apps/server`: the server. Node, Hono, SQLite, better-auth, and the driver
  that runs the sandboxes
- `packages/shared`: the contract. Zod schemas, the event stream, the reducer,
  the backend interface and the socket frames
- `packages/mock`: sample data and a scripted backend, so the UI runs with no
  server
- `infra/sandbox`: the sandbox image, a Linux desktop with one screen per chat
- `infra/server`: the installer. Docker, gVisor, the firewall that fences
  sandboxes in, the service, HTTPS and the `agentic-ops` command

## Install

You need a server with Debian 13 or Ubuntu 24.04, at least 2 processors and 4 GB
of memory, and a name that points to it. As root:

```sh
git clone <this repository> /opt/agentic-ops
/opt/agentic-ops/infra/server/install.sh ops.example.com
```

It ends with a link to create your account. The link works once. After that,
sign in to Claude under Settings, Connections.

Without a name the app only listens on the server itself. Reach it with
`ssh -L 8787:localhost:8787 root@<server>` and open http://localhost:8787.

`agentic-ops` looks after it: `status`, `logs`, `setup-link`, `update` and
`restore <file>`. Data is in `/var/lib/agentic-ops`. Turn on nightly backups
under Settings, Backups.

To offer sign-in with Google, GitHub or Apple, put `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET`, or the same for `GITHUB` or `APPLE`, in
`/etc/agentic-ops.env`. The return address to register with them is
`https://<name>/api/auth/callback/<google, github or apple>`. Then run
`systemctl restart agentic-ops`.

## Develop

```sh
pnpm install
pnpm sandbox:build   # needs Docker running; repeat after changing infra/sandbox
pnpm dev             # server on 8787, app on http://localhost:5173
pnpm dev:mock        # the app alone, on sample data
pnpm typecheck
pnpm test             # needs Docker running, and Claude Code installed
```

Use `localhost`, not `127.0.0.1`: the server refuses other origins. Data lives
in `data/`.

Sandboxes use Docker's own runtime unless `SANDBOX_RUNTIME=runsc` is set, which
runs them under gVisor and needs Linux. `SANDBOX_MEMORY` and `SANDBOX_CPUS` set
the limits for each one. A running sandbox keeps its old image and limits until
it is stopped.

## License

Apache 2.0. See `LICENSE`.
