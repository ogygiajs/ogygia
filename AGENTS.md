# Working on ogygia

The north star for building ogygia, for people and coding agents alike. When a case is not covered
here, pick the choice that keeps these ideas true. What a check already enforces is not repeated
here: the check's own message says it.

- `CONTRIBUTING.md`: naming, how to verify a change, bench files.
- `internal/notes/INVARIANTS.md`: trust boundaries, and why some designs must stay as they are.
- `packages/machine/README.md`: every primitive, with examples.
- `.claude/skills/ogygia/SKILL.md`: how an app USES ogygia. Read it before inventing a workaround.

## What ogygia is

SSR regions for SvelteKit, with no patches to Kit or Svelte. A page is server HTML; only the parts
that need it get JavaScript, and only when they need it. ogygia runs in production in large apps,
so a change that alters output without meaning to is worse than no change.

The words (full list: `apps/docs/src/content/docs/08-reference/04-glossary/+doc.svx`):

- **Region**: a part of the page with its own rule for where its HTML comes from and when its JS
  runs; an `<ogygia-region>` in the HTML. Public names say region, never island.
- **Island** (client island): a region that renders on the server and wakes on its `wake` schedule.
- **Server island** (`render: 'deferred'`): the page ships a fallback; its HTML is fetched later.
  The gap it fills is a **hole**.
- **Lake** (`wake: 'none'`): static server HTML inside an island; it ships no JS.
- **Held region**: a region as a value, `region()` on the server and `<Region of={…} />` on the page.
- **Nesting rule**: the closest marked parent decides.

## The philosophy

**Correct over easy.** When the short version and the correct one behave differently, build the
correct one and say what the short one gets wrong.

**Grow the sphere.** Fix the model, not the caller: widen one concept so it answers the new case,
and delete the special cases it absorbs. No flag, per-caller patch or second mechanism beside the
first. A good fix usually deletes more than it adds.

**State is explicit.** Anything with a lifecycle is a `@ogygia/machine` primitive, never boolean
pairs, generation counters or "is it still the same one" checks by hand. Pick by need (what each
rules out: `packages/machine/README.md`):

- named states and legal moves: `$machine`; async that must not land late: `scope().task()`
  (returns `STALE`); cleanups, listeners, timers: `scope()`;
- one job per key: `flights()`; retries: `policy()`; ordered sends that survive failure: `outbox()`;
  all-or-nothing changes: `stage()`; "is this answer still current?": `world()`;
- one event at a time per owner: `mailbox()`; exclusive access: `lock()`; a cap on work in flight:
  `queue()`; a choice from several finite inputs: `decisions()`.

Every listener, timer, observer and fetch has an owner. A wait never hangs: if what it waits for
can no longer happen, it settles with `STALE`.

**Rules are code, not comments.** A "must" is a rule (`packages/core/src/rules.ts`), a type, a lint
rule or a test, never a sentence. To remove a comment, first write the test that fails without its
knowledge, then delete it. A waiver names the rule it waives and why.

**No silent failures.** Every failure is handled with a reason or reported with a message code and
its `https://ogygiajs.dev/e/<code>` link, worded for the person who has to fix it.

**Every bug is proved first.** A fix is two commits: a test that fails on the old code (run it and
note how it fails), then the fix. The test's name says the behavior in plain words.

**Real conditions.** Test in real browsers and real builds; find races with seeded simulation
(DST) and keep each ordering it finds as a seeded test. A refactor that should not change output is
checked old against new and must be byte-identical.

**Small, and paid only by those who use it.** The boot is small and does not load Svelte. A feature
most pages never use loads on use or folds out at build time.

## The public surface belongs to the owner

- A new public API needs the owner's yes before it is built: an export, an option key, a hook
  name, a package.json field, a wire or file format, a message code an app would match on. Stop at
  the design point and ask, with options and a recommendation. A "go" on a feature is not a go on
  every surface it grows. The plugin API (`definePlugin`, build hooks, `ctx.*`) is internal.
- No customer, employer, vendor or product names anywhere: code, tests, fixtures, commits, PRs,
  issues. Use generic stand-ins (`<x-widget>`, `example.com`, "a CMS page").

## How work lands

- `main` is development (PRs target it). `latest` is what npm has, moved only by the release
  workflow. `lts-0.12` is the 0.12.x patch line.
- A PR is one coherent change. Stacked PRs bring in their parent by merging, never by rebasing.
  Never force push.
- No commit carries a `Co-Authored-By` trailer naming Claude or Anthropic: `internal/checks/no-ai-coauthor.ts`
  fails the `lint` job on one.
- Every user-visible change gets a changeset line, named by package. Never hand-edit a CHANGELOG.
  The version PR and the release are the owner's call.
- Main requires `ci ok` and `lint`; `lint` has no bypass, admins included. Scripted edits are fine; read every change and the diff before you commit.
- The workspace's shape (catalog versions, no `.mjs`, package code in `src/`, no runtime package
  cycles) is `internal/checks/workspace-shape.ts`'s; the agent docs' paths, sections and names are
  `doc-refs.ts` and `skill-names.ts`'s.

### Review rounds (owner's rule, 2026-12-06)

- After 3 failed review rounds on one change, stop and rethink (design, scope, or accept documented
  limits), and tell the owner.
- From round 2 on, review only code changed since the last reviewed head, plus old code it touches.
  Older findings go to issues or known limits.
- Flag similar bugs as one class and fix the class once.

## Agent orchestration

The owner's permanent workflow for running agents on ogygia. The provider and model identifiers in
this section are required for this workflow; the no-vendor-names rule above still applies everywhere
else.

### Thin coordinator / dispatcher

- The coordinator is `opencode-go/deepseek-v4.1-flash` (`high`, `agent: "coordinator"`). It
  coordinates only: it never edits repository source or test files. Thin dispatch is enforced
  mechanically.
- It never merges a Hard-tier PR without citing a fresh Neon High review thread link on that exact
  SHA.
- Standing owner pre-authorization lets it self-rotate automatically at ~300K context tokens (or
  ~150 runs) through `t3_thread_launch`: write a handoff summary, drain active workers, and send a
  one-line `t3_thread_send` wakeup to successor `N+1` as draining workers finish.
- A successor coordinator (`N+1`) never reuses a predecessor's child threads via `t3_thread_send`;
  it always spawns fresh delegates.

### Implementation workers

- Use the `opencode` provider with the `opencode-go/` prefix in `build` mode by default. Fall back
  to BYOK `opencode/deepseek-v4.1-flash` (`variant: "high"`, `agent: "build"`) ONLY if OpenCode Go
  denies requests on a 5h/weekly quota cap; never use other `opencode/` API models.
- #1 default: `opencode-go/deepseek-v4.1-flash` (`high` or `max`), rotated every 2-3 PRs or about
  250 steps.
- #2 short surgical hard-logic only (under 50 steps, no long polling):
  `opencode-go/glm-5.3` (`high`), never `glm-5.4`.
- #3 last-resort escalation: `opencode-go/kimi-k3.1-pro` (`high`).
- Do not use OpenAI GPT or Antigravity Opus. Claude Code is a fallback only after a Neon Architect
  rethink stalls on a Hard blocker.

### Mandatory binary escalations

Escalate to a fresh Gemini Neon Architect (`antigravity_antigravity_aw` / `gemini-4-neon`) in these
five cases:

1. Hard-tier paths: `packages/*/src`, `internal/formal/src/`, formal TLA+ specs, security and gates,
   or `AGENTS.md`.
2. Any edit, skip, or weakening of an existing test or fixture.
3. A failed Round-2 review: automatic rethink (see below), with no third blind retry.
4. A new public API, a semantic ruling, or a cross-PR conflict.
5. An owner-facing design choice.

This refines the review-rounds rule above: a failed Round-2 review triggers the Neon Architect
rethink immediately (no third blind retry), and if a review still fails after that (the third failed
round), the change stops and goes to the owner.

Use `thought_level: "medium"` by default. Use `thought_level: "high"` only for core soundness,
formal-invariant designs, and Round-2 rethinks.

### Tiered cold code reviewers

Each review round starts with a fresh, read-only context.

Tiers: Easy is docs, lint fixes, renames, and mechanical edits; Medium is ordinary features and bug
fixes; Hard is runtime (`packages/*/src`), races, compiler, security and gates, formal specs,
`internal/formal/src/`, public API, and `AGENTS.md`.

- Easy and Medium tiers: `gemini-helium` (`high`) approves directly. Escalate to `gemini-4-neon`
  (`high`) after one or two failed Helium rounds, or when soundness or design is in doubt.
- Hard tier: `gemini-helium` (`high`) runs the Round 1 pre-screen. A fresh `gemini-4-neon` (`high`)
  is then mandatory for the final soundness review on the exact clean head SHA before merge. Never
  merge a Hard-tier PR on Helium alone.

## Before you call something done

1. Run the narrow check locally (`pnpm --filter <pkg> check`, one spec); CI runs the full suites.
2. `pnpm format` and `pnpm lint` are clean. Size growth past budget says why in the PR body, on a
   `Size baseline: <why>` line; speed growth past budget says why in the PR.
