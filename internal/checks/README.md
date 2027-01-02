# internal checks

Scripts we run by hand (or from an agent loop) to check ogygia's own tools and costs. None of them
ship, and only the ones under "Run in CI" run in CI. Each script's header says what it checks and how to run it; run
them from the repository root, for example `node internal/checks/all-keys.ts`.

The framework benchmark (ogygia against SvelteKit, Astro and Mochi, Lighthouse and bytes) no longer
lives here. It moved to its own public repository,
[ogygiajs/bench](https://github.com/ogygiajs/bench), which benchmarks every ogygia pull
request and every push to `main`.

## Run in CI

`*.test.ts` files here run with `pnpm lint:test`, which CI runs.

| script                  | checks                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attack-surface.ts`     | `internal/notes/ATTACK-SURFACE.md` is the map the code makes now: run it after a change                                                                                                     |
| `blocked-filenames.ts`  | browser-shipped source paths and client chunk naming sources hold no ad-blocker trigger word (#2977)                                                                                        |
| `changeset-private.ts`  | a changeset names a public package, never only private ones (`packages/config`, `packages/tooling`; `e2e.yml`'s `lint` job)                                                                 |
| `fixed-group-npm.ts`    | every public package in the changesets fixed group is on npm before `release.yml` publishes                                                                                                 |
| `doc-imports.ts`        | every `import { … } from '<our package>/…'` in a doc sample names what that entry exports                                                                                                   |
| `doc-refs.ts`           | every path, link, `Test:` line, note and cited note section the agent docs name exists; every line a formal promise quotes is still in the machine docs; the skill says nothing twice       |
| `no-ai-coauthor.ts`     | no commit a PR adds, made after the cutoff, has a `Co-Authored-By` trailer naming Claude or Anthropic (a PR step and `pnpm lint`, against its base)                                         |
| `no-changelog-edits.ts` | a change never edits `CHANGELOG.md` by hand; the release workflow's version commit is exempt (a PR step and `pnpm lint`, against its base)                                                  |
| `test-first-commits.ts` | a PR's conventional `fix` commit comes after an earlier commit that touches only test files (a PR step and `pnpm lint`, against its base)                                                   |
| `new-waivers.ts`        | a waiver comment a change adds (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `svelte-ignore`, `oxlint-disable*`) says why (a PR step, against its base)                                 |
| `skill-names.ts`        | every import attribute, component, option and name the shipped skill uses is one the code has (or a listed example)                                                                         |
| `workspace-shape.ts`    | one catalog version per shared dependency, no `.mjs`, package code in `src/`, no runtime package cycles, `packages/ogygia` depends only on core and compiler and forwards no plugin subpath |

## Answer keys

An answer key plants known problems on a page of the devtools lab (`packages/devtools/e2e/app`)
and checks that the devtools or the profiler name exactly those, and nothing on the decoys.

| script                    | checks                                                                 |
| ------------------------- | ---------------------------------------------------------------------- |
| `all-keys.ts`             | every key below, each with the server it wants (`--quick`: dev keys)   |
| `devtools-answer-key.ts`  | the devtools Page tab finds each planted island problem                |
| `devtools-session-key.ts` | the Record tab names each planted problem in a recorded session        |
| `devtools-a11y-check.ts`  | the dock itself: axe and text contrast on every tab                    |
| `devtools-click-check.ts` | every clickable thing in the dock does something and throws nothing    |
| `devtools-build-check.ts` | devtools in a build stay off until the visitor's browser turns them on |
| `profiler-answer-key.ts`  | the profiler finds each `PATTERN` comment and flags no `DECOY`         |
| `profiler-browser-key.ts` | what a visiting browser measures reaches the profiler's report         |
| `profiler-score-key.ts`   | the page score ranks a fully hydrated page below its island twin       |
| `profiler-click-check.ts` | every control on the profiler's pages does something                   |
| `profiler-links-check.ts` | every "show the row" link in a report opens a row                      |
| `profiler-sweep.ts`       | every lab route profiles without a crash or a misplaced pattern        |
| `cache-bust-check.ts`     | an `immutable` cache never serves the last build's code after a deploy |

## Compiler

| script                         | checks                                                               |
| ------------------------------ | -------------------------------------------------------------------- |
| `compiler-stress.ts`           | repeated real builds: transform time, byte determinism, cache hits   |
| `compiler-micro.ts`            | pathological inputs straight into the transform: no blowup           |
| `integration-prop-contract.ts` | island props survive the server to client trip, and cannot escape it |

## Old against new

| script            | checks                                                                                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `old-new.ts`      | the base and this checkout give every fixture app the same Kit output, transformed modules and served pages, byte for byte (`--noise`: itself)                                               |
| `old-new.test.ts` | the comparator: what it rewrites (build key, response mark, the server's host, Kit's remote-entry order, a static file's mtime, tokens that vary between two asks), and that nothing else is |

## Comments sweep (#512)

| script            | does                                                                              |
| ----------------- | --------------------------------------------------------------------------------- |
| `comments.ts`     | lists what `ogygia/structured-comments` reports under a path (`--table`: PR rows) |
| `flip.ts`         | breaks one line on purpose, runs a test command, wants red, puts the line back    |
| `new-comments.ts` | fails on a comment the change adds that the rule reports (CI `check`, PRs)        |

The rule's own tests: `pnpm lint:test`.

## Costs

| script           | measures                                                                    |
| ---------------- | --------------------------------------------------------------------------- |
| `server-cost.ts` | ogygia's per-request server cost on palaestra's `/bench-cms` vs its twin    |
| `client-boot.ts` | main-thread cost and hydration time of the same page in a throttled browser |
| `tbt-record.ts`  | records a throttled Chromium trace of one page load, plus call counts       |
| `tbt-blame.ts`   | blames that trace's long tasks the way Lighthouse does, beside real JS time |

The blame study: serve palaestra's build, then
`node internal/checks/tbt-record.ts http://localhost:4173/bench-cms/kit/ /tmp/kit` and
`node internal/checks/tbt-blame.ts /tmp/kit`. Compare `/bench-cms/kit/?xw=static` (no remount),
`/bench-cms/holes/` and `/bench-cms/no-regions/`.

`results/` keeps the last numbers worth comparing against: `server-cost-latest.md` and the heavy
profiler report `hell-profile*`. `results/server-cost-prof/` is the CPU profile `server-cost.ts`
writes; it is not committed.
