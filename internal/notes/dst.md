# Deterministic simulation (DST)

One seed drives a whole ogygia app: its servers, its visitors' tabs, the network between them, the
CDN, deploys and time. A failing seed replays the same run, step for step. This note keeps what the code cannot say;
`internal/sim/src` is the manual.

## Why happy-dom

happy-dom: only DOM lib with tabs, history, cookies, interceptable fetch, module scripts. Its gaps are patched in the sim, never in happy-dom.

## The differential

The fake browser's gaps were found by luck, each after hundreds of runs. The differential looks for
them on purpose (`internal/sim/src/differ.ts`): the same calm run played in the simulator and in
Chromium, Firefox and WebKit, with what ogygia observably did read the same way on both sides
(`packages/tooling/src/e2e/sim-observe.ts`) and put side by side after every action. A difference
every browser shows alike is the simulator's; one only some show is an engine's.

## Known limits

- Server instances of one world share this process's globals, except the `Symbol.for` registry:
  each instance has its own (`own_symbols`), so ogygia's slots there (its request context, signing
  key, caches, plugin hooks) are each instance's, as on two machines. One registry for all once
  let one instance's hooks answer for the other's renders (a hole's `pv=` came and went). State
  pinned to `globalThis` under a string is still shared. What a world's servers pin there is taken
  off when the world ends, so the next world in the process starts from nothing. A server's timer
  runs in the context it was set in (its instance, its clock skew), as Node's own do.
- A built app is loaded with Node's own `require` (of ESM), not `import()`, so vitest's module
  runner does not load it a second way (under it, the server's first request never answered).
- Nothing is garbage collected in a run (`WeakRef` holds, no finalizer runs): collection happens
  on the host's real schedule, so it would not replay.

## Findings

A real bug gets a GitHub issue (labels `bug`, `dst`) and a failing test on its own branch
`sim/found-<name>` (`internal/sim/test/found/`). Until its fix lands, its shape is in `KNOWN`
(oracles.ts): a seed whose only difference a filed bug explains is counted `known`, not failed.
An empty region a filed bug explains is in `KNOWN_EMPTY` (by the region's shape), and a line a
page says because of one in `KNOWN_SAID`.

## Adding an oracle

1. Write a function (or class) in `internal/sim/src/oracles.ts` that returns `Broken | null`.
2. Say in its comment what it normalizes away and why.
3. Call it from `internal/sim/src/cli.ts`, after each action or at rest.

`oracles.ts` is the list of oracles; each one's comment says what it judges.
