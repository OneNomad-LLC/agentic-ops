# Agentic Ops

An operations platform where a Director keeps bots working on many projects at
once, alongside permanent agents.

It runs on your own server, with your own Claude or ChatGPT plan, API keys or
local models. Bots work in separate Linux computers, and anything that changes
the world outside waits for your approval.

## Layout

- `apps/web`: the UI. React 19, Vite, Tailwind v4, Radix, TanStack Query, Zustand
- `apps/server`: the server. Node, Hono, SQLite, better-auth, and the driver
  that runs the sandboxes
- `apps/desktop`: the app for macOS, Windows and Linux. Electron, showing the
  server's own pages, and letting projects work in a folder on that computer
- `packages/sandbox`: runs sandboxes in Docker, here or on another computer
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
git clone https://github.com/OneNomad-LLC/agentic-ops /opt/agentic-ops
/opt/agentic-ops/infra/server/install.sh ops.example.com
```

It ends with a link to create your account. The link works once. After that,
sign in to Claude under Settings, Connections.

Without a name the app only listens on the server itself. Reach it with
`ssh -L 8787:localhost:8787 root@<server>` and open http://localhost:8787.

`agentic-ops` looks after it: `status`, `logs`, `setup-link`, `reset-link`,
`update` and `restore <file>`. Data is in `/var/lib/agentic-ops`. Turn on nightly backups
under Settings, Backups.

New versions show up under Settings, Updates, with a button to install them. It
can also install them by itself, which is off until you turn it on. An update
builds the new version on the server, so it takes a few minutes. If the new one
does not start, the old one and its data are put back.

If you forget your password, "Forgot your password?" on the sign-in page emails
you a link, once a mailbox is connected under Settings, Connections. Without one,
`agentic-ops reset-link` prints a link on the server. In a development copy that
is `pnpm --filter @agentic-ops/server reset-link`.

To offer sign-in with Google, GitHub or Apple, put `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET`, or the same for `GITHUB` or `APPLE`, in
`/etc/agentic-ops.env`. The return address to register with them is
`https://<name>/api/auth/callback/<google, github or apple>`. Then run
`systemctl restart agentic-ops`.

## The desktop app

It shows the same interface, stays in the menu bar and gives notifications. In
it, a project can be linked to a folder on your own computer: its bots then work
there, in a Linux computer that Docker runs, which sees the linked folder and
nothing else of yours. Work pauses while your computer is away. If you choose "On
this computer too" when you link it, the project's bots can also run commands on
your computer itself, to build and test with your own programs. Those run as you,
so they can reach more than the folder. A permanent agent
can be given folders too, read only or open to changes, from its Access tab. Bots
can also use a model server that runs on your computer.

```sh
pnpm --filter @agentic-ops/desktop start      # run it from here
pnpm --filter @agentic-ops/desktop dist       # packages for this system, unsigned
```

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

## Release

Servers and desktop apps look for new versions in the GitHub releases of the
`repository` in `package.json`, which has to be public. A fork changes it there
and in `apps/desktop/package.json`.

```sh
pnpm release 0.2.0                # sets the version, commits and tags
git push origin HEAD v0.2.0       # builds the desktop apps into a draft release
```

Publish the draft on GitHub once its files are there. That is when it is offered.
macOS only lets a signed app replace itself. For that the repository needs the
secrets `MAC_CERTIFICATE` (a Developer ID certificate as base64),
`MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and
`APPLE_TEAM_ID`.

## License

Apache 2.0. See `LICENSE`.
