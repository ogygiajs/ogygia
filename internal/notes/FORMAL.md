# Formal models

ogygia's primitives make promises: a wait never hangs, a cleanup runs once, a send is never
dropped. Tests check the orders we thought of. A model checker checks every order, at small sizes.
The models live in `internal/formal`. They are written in TLA+ and checked by
[everystate](https://www.npmjs.com/package/everystate), a TLA+ checker built to WebAssembly: no
Java, nothing to install past `pnpm install`.

## Run them

```bash
pnpm formal          # every model at its small sizes, and every planted bug (a few seconds)
pnpm formal:write    # make the generated machine modules again, after a machine() changes
pnpm lint            # includes the check that the generated modules match the code
```

CI runs `pnpm formal` in the check job, then fails when the traces it wrote differ from the ones
committed (run `pnpm formal` and commit `internal/formal/traces/`). `pnpm lint` runs the match check.

## What is where

| Path                              | What it holds                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `internal/formal/promises/`       | What a user is owed, as TLA+ operators, written from the README and AGENTS.md (each quotes the line it comes from). No mechanism. Never written from the code.                             |
| `internal/formal/designs/`        | How the code keeps the promise: one module per primitive, with every call into app code as its own step, what it owes and when each one owed is busy. Each checks the promise's operators. |
| `internal/formal/machines/`       | Generated. One module per `machine()` definition in every package, from the definition's own `graph()`. Do not edit.                                                                       |
| `internal/formal/traces/`         | Each planted bug's counterexample, step by step, written by `pnpm formal`.                                                                                                                 |
| `internal/formal/src/models.ts`   | The list of models: the code each stands for, its sizes, its properties, its planted bugs, and `today` (planted bugs the code on main still has).                                          |
| `internal/formal/src/machines.ts` | The generator and the match check.                                                                                                                                                         |
| `internal/formal/src/run.ts`      | `pnpm formal`.                                                                                                                                                                             |
| `internal/formal/src/graph.ts`    | A design's state graph, as the checker prints it, and the walks that take every step of it.                                                                                                |
| `internal/formal/src/rigs.ts`     | The rigs: which designs a browser test drives the real code along, at what sizes, and which planted bugs no step of it can tell.                                                           |

## Add a model

1. Write the promise first, in `promises/<Thing>Promise.tla`, from the docs: quote the README or
   AGENTS.md line each operator comes from. If the docs do not say it, ask before you write it.
2. Write the design in `designs/<Thing>.tla`. `EXTENDS Prelude, Planted`, and
   `P == INSTANCE <Thing>Promise`. It declares `Init`, `App`, `Owers`, `Busy(o)` and `OwedBy(o)`,
   and never `Owed`, `Rests`, `Next`, `Spec` or any fairness: the run builds those (step 5). Make each call
   into app code (a callback, a cleanup, an observer, a fetch) its own step, where the app may do
   anything: move a machine, close a scope, post again. A step of the app's and a step the design
   owes are two steps, even when the code takes them one after the other (what a handler waits on
   settles; then the box takes it back).
3. Name every step of the app in `App`, one action per line, so a trace names its steps: a post,
   a put, a get, an acquire, a move, a close, a cancel, an abort, a stop. Nothing owes these.
4. Name what the design owes: `Owers`, a set, and `OwedBy(o)`, the steps that must follow for
   each once something started. The rule: **what started ends**. The code's own steps go on; app
   code the code called returns (an observer, a cleanup, a handler's turn); work the app started
   that the code waits on ends (a try comes back, a fetch lands, a part of a `Promise.all`
   settles, what a handler waits on settles,
   a job holding a queue's place releases it, an owner holding a lock frees it). Work that never
   ends hangs any code, so no primitive can promise past it. One owed per thing that can be owed
   at once (each handler, job, owner, flight, item), or one (`{"move"}`) when only one thing is in
   progress at a time. `Owers == {}` when every step is the app's, and then the model in
   `src/models.ts` says why in `owes_nothing` (the run checks `Owers` is empty exactly when the
   model says so, so a design never drops what it owes unsaid).
5. Say when each one owed is busy: `Busy(o)`, a state predicate, true while o has work started
   that has not ended (a handler posted and not done, dropped or STALE; a job pushed and not
   released; a flight out). Write it from the docs' promise, never from the guards of the steps
   it owes: a `Busy` that only copies when an owed step can be taken hides exactly the stuck
   states the run looks for. The run builds the rest, the same for every design, in `src/run.ts`:

   ```tla
   Owed == \E o \in Owers : OwedBy(o)
   Rests == ~(\E o \in Owers : Busy(o)) /\ UNCHANGED vars
   Next == App \/ Owed \/ Rests
   Spec == Init /\ [][Next]_vars /\ \A o \in Owers : WF_vars(OwedBy(o))
   ```

   so fairness is only ever on what the design owes, and the design rests exactly when nothing is
   busy, by construction. A design, or a module it extends, that defines anything the run builds
   (`Owed`, `Rests`, `Next`, `Spec`, or a rule below), however it is spaced, is refused by name,
   and so is `WF_`, `SF_` or `ENABLED` in any module a run reads (the design, its machine, and
   every module they extend or instance, the promises and `Prelude` among them): only the run says
   what is fair and reads what is enabled. Every run holds each design to four rules:
   - `GoesOnOrRests`: while anything is busy, a step the design owes can be taken and changes
     something. Only an owed step counts: an app's step (a close, a cancel, a deadline) never
     stands in for the design's own progress, and a step that changes nothing never hides a stuck
     state.
   - `BusyWhileOwed`: a step owed by o is only ever taken while o is busy, so `Busy(o)` is never
     narrower than what o is owed.
   - `OnlyTheAppStartsWork`: an owed step never makes anyone busy who was not (an action
     property). Work starts only by the app's steps, so owed steps cannot pass work from one to
     another for ever, each one briefly done on every lap.
   - `WhatStartedEnds`: `Busy(o) ~> ~Busy(o)` for each one in `Owers`. Weak fairness is met by
     owed steps that go round for ever without ending; this is not, so every one the design owes
     is held to a liveness property even when the design states none of its own. App code a
     design calls ends too: a handler waits at most `MaxWaits` times.

6. Define each property as an operator of the design that reads the promise: a state property
   for `invariants`, an action property (`[][...]_vars`) for `properties`, and `P ~> Q` for
   `liveness` (what the docs promise will happen, under the fairness of step 5). A design with a
   call stack or work in flight states the liveness that it ends. A property the docs promise by
   one owed step alone (a job waiting at its deadline goes stale by the timer, even when no holder
   ever releases) goes in the model's `fair_only_on`, by property, with an operator of the design
   naming that part of `Owers` (`Timers`): the run checks it again, in a run of its own, under weak
   fairness on that part alone, with `WhatStartedEnds` for that part, so the rest of what is owed
   cannot stand in for it. The part must be smaller than `Owers`: the run refuses all of it by name.
7. Add it to `MODELS` in `src/models.ts` with small sizes. Small is the point: two or three of each
   thing. Keep the whole run well under a minute.
8. Plant a bug for every property, and, for a design that owes anything, at least one that only a
   progress check finds (below). `pnpm formal` fails on a model without them.

A design that needs a machine's states and steps reads its generated module: set `over` to the
module's name and the design gets `States`, `Initial` and `Steps(s)` from it. The waits design
reads stage's.

## Plant a bug

A property nothing can break checks nothing. So each one gets a bug planted in the design:

```tla
Next ==
    ...
    /\ line' = IF Bug("lifo") THEN <the bug> ELSE <the design>
```

and an entry in the model's `bugs`: its name, the one property it must break, and what the code
would get wrong, in plain words. `pnpm formal` runs the design once with no bug (everything must
hold, and no state is stuck), then once per bug with only that bug planted and only its property
checked: the checker must find that property broken. A bug it does not catch fails the run. A
design reads `Bug` only as `Bug("name")`, by a bug's name (never passed to another operator), and
never reads `Bugs`; each is refused by name. Each planted run starts from the design's own initial
states: the run checks, by meaning, that every initial state with the bug planted is one of the
design's with no bug (`StartsAsTheDesign`, the design instanced with `Bugs <- {}`, over `Init`
alone), however `Init` reaches `Bug`, and fails a planted run with no state to start from. A run
with no bug that finds no state fails too, since it checks nothing.

A bug whose `breaks` is `DEADLOCK` leaves the design stuck: its run checks `GoesOnOrRests` alone
and must find it broken. Plant one where a stuck state can be written (a move or close that never
returns, a turn or a line that never moves). Every model that owes anything needs a bug that only
a progress check finds: it leaves the design stuck or breaks a liveness property, and the run
checks it against every safety property (the model's invariants and action properties, and
`BusyWhileOwed` and `OnlyTheAppStartsWork`) and finds them all holding. Each such bug must also
break `WhatStartedEnds` (under the property's own fairness, for one in `fair_only_on`): a stuck
state or an endless loop the bug makes is one where something stays busy. So a `Busy` narrower
than the work, which would let that state rest, fails the run by name, wherever a planted bug
reaches. `test/run.test.ts` holds the runner to this: for every design that owes anything, a
`Busy` that is never true and one that is always true fail the run; a step that changes nothing
added to `App` changes no verdict; a mailbox that never takes one handler back fails both by its
liveness and, with that taken away, by `GoesOnOrRests` alone; a close that goes round for ever
fails by `WhatStartedEnds` with Scope's own liveness taken away; a queue whose deadline timer
never fires fails although every holder releases; two owed passing work back and forth for ever
fail `OnlyTheAppStartsWork`; a `Busy` copied from the guards of what is owed fails, by name where
a planted bug shows the stuck state it hides; and fairness or a `Spec` written in a design,
fairness written in `Prelude`, a `Rests` written in a design or in a module it extends (however
it is spaced), a `Busy` that reads `ENABLED`, `fair_only_on` over all of `Owers`, and
`Owers == {}` with no `owes_nothing` are each refused by name.

## Rigs: the code walked along a design

A model checks the design. A rig checks that the code is the design. It is a Vitest browser test
that drives the real runtime one step of the design at a time, along every step of the design's
state graph, and after each step compares what the code shows with the design's state.

- `src/graph.ts` asks the checker for the graph (`PrintT(ToJson(...))` on every state it finds
  and every step it takes), so the graph is the checker's own, never a second reading of the
  design. `walks` covers it: walks from the start that, between them, take every step, each ending
  in a state the rig says is a rest (nothing of the code's half done), so the next walk starts
  clean.
- `src/rigs.ts` lists the rigs. A rig's sizes are smaller than its model's: the model checks
  thousands of states in a second, the browser takes each step for real.
- The browser test reads the plan through a browser command (`formal_rig` in
  `packages/core/vitest.config.ts`), and turns each step of the design into what the app or the
  code does: put a region on the page, take it off, touch it, let a teardown check run, let its
  module land (each entry waits on a gate the rig opens, `ok` or `broken`), give it its turn, and
  inside its component's own code take the app's steps the design takes there.
- What it compares comes from the runtime's rules tier, which folds out of production:
  `note_region` / `region_now` (a region's life and wake, and whether it holds its island) in
  `packages/core/src/runtime/rules.ts`, and `hold_turns` / `give_turn` in `schedule.ts` (the rig
  gives each turn by hand, so a turn comes exactly where the design takes it). Moves are counted
  with `observe()`, failures by the codes said on the console.
- A step the code cannot take as the design does fails the test, with the walk, the step and both
  states. Decide from the docs which one is wrong: the code (a real bug, proved first, below) or
  the design (fix it, and say why in the PR).

| Design     | Rig test                                                | Sizes                        | States | Steps | Walks |
| ---------- | ------------------------------------------------------- | ---------------------------- | ------ | ----- | ----- |
| RegionWake | `packages/core/test/browser/formal-region-wake.test.ts` | 2 regions, 2 visits, 1 leave | 1939   | 4038  | 996   |

### `today`

`today`, in `src/models.ts`, names the planted bugs the code on main still has. A rig holds it to
that: it walks the graph with `today` planted and every step must match; then, for each other
planted bug, it walks to each step the bug adds (from a state the design without it shares) and on
to a rest, and the code must differ somewhere on the way. A bug no step of the rig can tell is
listed in the rig's `unseen`, with why; every other one the rig must tell, so a bug the code
really has cannot sit outside `today`.

## Read a trace

Each caught bug writes `traces/<Model>.<bug>.txt`: what the bug is, the property it breaks, then
every step from the start. A step is named by its action (`ObserverHearsAndMoves` reads as
"Observer hears and moves") and lists the variables it changed, before and after. The first step
lists them all. A broken liveness property ends with the loop the run goes round for ever ("Then
it goes back to step 8"), or "Then nothing more happens, for ever" when it stops short.

## When a model finds a real bug

The code does what a planted bug does. Prove it in the code first, as AGENTS.md says: a test that
fails on main, run and noted, in its own commit, then the fix. If the fix is large, file an issue
(label `bug`) and add the planted bug's name to the model's `today` list until it is fixed.

## Decided by a model

- **A move inside a move.** `go()` is synchronous and answers at once, and a cleanup's throw is the
  move's, so a move made inside app code that a move called runs at once. What hears moves does
  not nest: a move made while observers are being told is told after the move being told, to every
  observer (`designs/Moves.tla`; the code used to tell it at once, inside the first observer).
- **A parent closed inside its child's close** runs its own cleanups once the child's close is
  done (`designs/Scope.tla`). The code does not yet (#2368): `Scope` lists it in `today`.
- **A cleanup given to that parent after it was marked closed** runs at once, as one given to any
  closed scope does, even while the child still has cleanups to run (`AtOnceWhenClosed`). It was
  given after the close began, so it is not one of the parent's own cleanups that the child closes
  before; holding it until the child is done would break "a closed scope lets go of anything given
  to it at once".

- **A region removed in its own mount mounts nothing**, and its wake goes back to cold: the code
  disposes what it hydrated (`hydrate_island` returns null when the region left during its own
  mount), so the design, which first mounted it, was wrong and now matches.
- **A throw in a component's own code is said even when its region left in that same code.** The
  rig found the code dropped it: the teardown check ran before the wake's catch, which then saw its
  visit over and stayed quiet, as it rightly does for a download the region no longer needs.
  `region-wake.md` 4.4 says a throw while hydrating is said with its code; the code now says it.

## What the models do not say

- **No liveness for waits.** A machine's wait settles once its state comes or can no longer come
  (`NeverHangs`, a state property); a machine that never moves or stops again leaves a wait out,
  rightly, and every move and stop is the app's choice, so the waits design owes nothing
  (`Owers == {}`) and rests in every state. It needs no progress bug: there is no progress it
  owes.
- **Progress past work that never ends.** A flights caller hears its flight once the work ends
  (`CallerHears`), a lock waiter is served once each holder frees (`WaiterServed`), a queued job
  starts once each holder releases (`WaiterServed`): each assumes that work ends. Work that never
  ends holds them for ever, as it would in any code. A queued job with a deadline is the one
  exception the docs promise: it goes stale by the queue's own timer, even when no holder ever
  releases (`TimedWaiterServed`, checked under fairness on the timers alone).
- **No property of each machine's graph.** The waits design reads a machine's steps, but what it
  checks holds for any graph (the states ahead are read the same way the promise reads them, and
  `stop()` settles every wait), so it runs over one machine, stage, not every one. The docs
  promise nothing about a definition's shape: 19 of the 39 machines are long-lived and have no final state
  (a region's `wake`, the router's `navigation`), so "every state can reach a final one" is not a
  rule. The generated modules are kept matching the code (`pnpm lint`) for the designs that read
  them.

## The core runtime's designs

- **RegionWake** (`designs/RegionWake.tla`, from `flows/region-wake.md`): regions put on the page,
  taken off, moved, a page navigated away; a wake that loads its code, waits for its turn and runs
  its component's code, inside which the app may take any region off the page, put one back or
  touch another; teardown checks that run at the microtask checkpoint. It says a live island is
  its lifetime's own (`LiveInItsVisit`), a lifetime mounts once (`WakesOnce`) and ends once
  (`EndsOnce`), a region off the page is at rest once torn down (`LeftAtRest`), a failure is said
  (`FailureSaid`), and a wake settles (`WakeSettles`). It does not say yet: `offline` and
  `retrying` (a download that fails and is tried again), `wake="visible"` and the other schedules
  (one "fires" stands for each), held clicks and their replay, hydration's strict attempt and its
  recovery, or a lake around the region.
- **RegionHole** (`designs/RegionHole.tla`, from `flows/holes.md`): a hole's fetches, a twin's
  answer, a write at its address, a refresh, a retry and a fresh mint of its address. It says an
  answer painted is for the hole's address now (`ForIt`), only an answer changes what it shows
  (`OnlyAnAnswerChangesIt`), no retry runs over an answer (`NoRetryOverAnswer`), a hole off the
  page is at rest (`LeftAtRest`), and a fetch settles (`Settles`). It does not say yet: batches
  (one fetch for many holes), streamed answers, a kept fallback, or a hole's island waking (that
  is RegionWake's).
- **HydrateDrain** (`designs/HydrateDrain.tla`, from `flows/region-wake.md`'s turn): regions that ask for their turn, scroll into or out of view, load
  code, and leave. It says one turn is given per task (`OnePerTask`), the view first
  (`ViewportFirst`), a region that left holds no turn (`LeftHoldsNoTurn`) and every turn asked for
  is given (`Served`). It does not count time: the 48 ms snapshot wait and the 1 s hold for the
  view are one "the timer fires" step each, so it does not say how long a turn waits.
- **Lakes** are not modelled: the docs promise no ordering between a lake's regions beyond what
  RegionWake and HydrateDrain already say of each region.

## What the models do not say yet

Promises in `packages/machine/README.md` (or a primitive's JSDoc) with no property and no planted
bug yet, tracked in #2375:

- **Queue:** a `start` that throws gives its place back, and the jobs after it still start;
  `cancel(job)` leaves a started job untouched; a `stale` that throws is reported, and the other
  waiting jobs still go stale; the lines with more rules (`priority`, `ready`, `windows`,
  `budget`), and a drain never stalls (a `yield` that throws is reported and the drain goes on; a
  rule that throws ends the drain, and the next push, release or `recheck()` drains again).
- **Outbox:** a put of an id still out joins it; the mode that is not `inOrder`; the deadline.
- **Mailbox:** a queued handler that throws is reported and the box goes on; `ask` gives `STALE`
  when its handler is dropped; `turn.wait(work)` outside a turn; a handler that loops on
  `turn.wait` for ever while the others still get their turns (`turn.wait` "ends the turn ...
  then queues for a turn again", so the box serves the rest meanwhile). The model bounds each
  handler to `MaxWaits` waits, so every handler's work ends, and cannot say this.
- **Flights:** `fresh`; retries; priority is never lowered; every caller of a failed flight gets
  the failure; an answer whose world moved while it was out is `STALE` for every caller and never
  kept; a caller with no signal holds the flight until it lands; `max` and `weigh` let the least
  recently used go first.
- **Scope:** a close runs its children first, then aborts its signal, then the rest; it throws what
  cleanups threw, after all ran.
- **Not modelled at all:** `stage` (a close before the commit runs every `discard`, newest first;
  a build that lands later has its steps run at once; the commit is one step, refused until ready,
  once closed and after a first one; one that throws runs its `undo` steps, then the `discard`
  steps), `world` (a stamp only moves forward; a keyed bump puts out of date only what read its
  keys; the key floor errs one way), caches (always bounded; the expired, then the least recently
  used, go first; a pinned value never goes for size; an older stamp never replaces a newer; each
  eviction heard once, in order; a notice that throws is reported and the rest still run), registries
  (refused once the owner ended; an owner's end takes only its own; walk-safe) and `policy` (the
  wait before each try, and tries stop at `attempts` or the deadline).
