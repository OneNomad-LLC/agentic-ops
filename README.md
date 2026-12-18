# Agentic Ops

An operations platform where director agents keep a roster of specialist bots
working, and the same setup doubles as a personal assistant team.

Early build: the UI shell runs on scripted sample data. The server and the
agent engine come next, against the same `packages/shared` contract.

## Layout

- `apps/web` — the UI: React 19, Vite, Tailwind v4, Radix, TanStack Query, Zustand
- `packages/shared` — the contract: zod schemas for the domain model, the event
  stream, the reducer, and the backend interface
- `packages/mock` — sample data and a scripted backend that implements the
  contract, so the UI runs with no server

## Develop

```sh
pnpm install
pnpm --filter @agentic-ops/web dev   # http://localhost:5173
pnpm typecheck
```