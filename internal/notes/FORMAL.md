# Formal models

ogygia's primitives make promises: a wait never hangs, a cleanup runs once, a send is never
dropped. Tests check the orders we thought of. A model checker checks every order, at small sizes.
The models live in `internal/formal`. They are written in TLA+ and checked by
[everystate](https://www.npmjs.com/package/everystate), a TLA+ checker built to WebAssembly: no
Java, nothing to install past `pnpm install`.

## Run them

```bash
pnpm formal          # every model at its small sizes, and every planted bug (about 80 s on an
                     # M-series Mac, 100 to 120 s on a CI runner; a turbo task, replayed when
                     # internal/formal is unchanged)
pnpm formal:write    # make the generated machine modules again, after a $machine definition changes
pnpm lint            # includes the check that the generated modules match the code
```

CI runs `pnpm formal` and the runner's own tests (`pnpm --filter ogygia-internal-formal check`, a few minutes, so not in the root `pnpm check`; they never run every model again, which `pnpm formal` does just before them) in their own jobs (`formal models`, and `formal runner` in four shards of the test files, each on a runner of its own, side by side and beside `check`; `formal pass` remembers the pass once all have passed). A runner shard ends a test that runs past 18 minutes by its name, and its step past 20, so a stall fails before the job's 25 minute cap, and the models job fails when
the traces it wrote differ from the ones committed (run `pnpm formal` and commit `internal/formal/traces/`). `pnpm lint` runs the match check.

## What is where

| Path                              | What it holds                                                                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `internal/formal/promises/`       | What a user is owed, as TLA+ operators, written from the docs (each quotes the line it comes from, and `pnpm lint:test` checks the docs still say it). No mechanism. Never written from the code. |
| `internal/formal/designs/`        | How the code keeps the promise: one module per primitive, with every call into app code as its own step, what it owes and when each one owed is busy. Each checks the promise's operators.        |
| `internal/formal/machines/`       | Generated. One module per `$machine` definition in every package, from the definition's own `graph()`. Do not edit.                                                                               |
| `internal/formal/traces/`         | Each planted bug's counterexample, step by step, written by `pnpm formal`.                                                                                                                        |
| `internal/formal/src/models.ts`   | The list of models: the code each stands for, its sizes, its properties, its planted bugs, and `today` (planted bugs the code on main still has).                                                 |
| `internal/formal/src/machines.ts` | The generator and the match check.                                                                                                                                                                |
| `internal/formal/src/run.ts`      | `pnpm formal`.                                                                                                                                                                                    |
| `internal/formal/src/graph.ts`    | A design's state graph, as the checker prints it, and the walks that take every step of it.                                                                                                       |
| `internal/formal/src/rigs.ts`     | The rigs' plans: the walks a browser test drives the real code along (each model's `rig`, in `models.ts`, says at what sizes, and which planted bugs no step of it can tell).                     |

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

   The run cannot tell whose step a step is. One the app chooses (a close, a cancel) listed in
   `OwedBy` counts as the design's own progress, and can hide a stuck state. So a review reads
   `Busy` and `OwedBy` against the docs: each step owed is one the docs say the code takes, or one
   app code the code called must end with.

6. Define each property as an operator of the design that reads the promise: a state property
   for `invariants`, an action property (`[][...]_vars`) for `properties`, and `P ~> Q` for
   `liveness` (what the docs promise will happen, under the fairness of step 5). A design with a
   call stack or work in flight states the liveness that it ends. A property the docs promise by
   one owed step alone (a job waiting at its deadline goes stale by the timer, even when no holder
   ever releases) goes in the model's `fair_only_on`, by property, with an operator of the design
   naming that part of `Owers` (`Timers`): the run checks it again, in a run of its own, under weak
   fairness on that part alone, with `WhatStartedEnds` for that part, so the rest of what is owed
   cannot stand in for it. The part must be smaller than `Owers`: the run refuses all of it by name.
   The temporal shape is the run's alone: `~>` once in each liveness property, `[][A]_vars` once
   in each action property, nothing temporal in any definition a property reads, and nothing
   temporal in any other module a run reads (past the generated machines), each refused by name
   with the definition it is in. So a
   property cannot hold only where an antecedent of its own does (`[]<>Taken => ...` is fairness
   of its own, `[](renders = 0) => ...` leaves behaviors out), and the run's fairness is the only
   fairness.
   A design and its properties read each set of names that `LEAST` says is read whole
   (`{ whole: n }`, such as `Regions`) whole: a module the run reads that names one (`"r1"`), and
   a property that picks one (a `CHOOSE` over the set, through any definition it reads), are
   refused by name. So the design is the same for every name, and a property narrowed to one name
   (`\A r \in {"r1"}`) cannot pass for all of them. A set of names the design tells apart, each
   its own case (`Kinds = {"css", "js"}`, phases), is `{ by_name: n, why }`, and the design may
   name each one. A set of strings must be one or the other: given a plain size, it is refused by
   name. Neither is the default, because each default fails one way: read whole would refuse every
   honest set of kinds, and by name would let a model whose entry forgot `whole` check one region
   for all. Sets of numbers (`Handlers`, `Jobs`) are ordered in their designs (post order, cleanup
   order), so they are not names: no symmetry holds there in the design. A property still holds
   of every element alike, of any set it ranges over: in its body, and in any definition it reads
   that the design's own `Init` and steps do not, an element it is handed (a bound name, a
   parameter) told apart by a value that reads no state (`f = 1 => ...`, `r \in {1}`,
   `q # MaxFlights`), or a set that reads no state and names some of its elements (`{1}`,
   `Flights \ {2}`), is refused by name. A definition the steps read is how the design runs
   (Scope's top and child, Flights' first flight), so it may tell elements apart.
   A liveness property has one shape, past the elements it ranges over: it leads from a call of a
   promise to a call of the same promise over the same words, `~P!Op(a) ~> P!Op(a)` (what the
   promise has not yet given comes) or `P!From(a) ~> P!To(a)` (the promise names where it leads
   from: a waiting job, a put out, parts settled). So where it leads from is written from the
   docs, never an antecedent of the model's own (`(waiting /\ Cardinality(...) > 1) ~> ...` once
   hid a lone caller). What the model still writes is its mapping of state into the promise's
   words (`caller[c] = "waiting"`); a mapping narrowed by state is not refused by any rule
   (below).
7. Add it to `MODELS` in `src/models.ts` with small sizes. Small is the point: two or three of each
   thing. Keep the whole run short (all models run side by side, in about 2 minutes now, set by the largest). Give each size its least value in `LEAST`
   (`src/run.ts`, apart from the model): the size at which every move the app may take is taken
   more than once and every planted bug shows. A constant that is no size (a policy, a mode) is
   held to its value there instead (`{ is: '"fast"', why }`): run at another, it is refused. A
   model run below its least size, or with a size that has none, is refused by name, so no model
   passes by being too small to show what it checks (RegionWake at one leave hides
   `no_detached_check`; at one region, a touch inside a mount). The floor holds of what the design
   runs at: a model that runs without a size `LEAST` keeps, a design (or a module it reads) that
   defines one as an operator of its own (`MaxFlights == 2`), and a constant the model runs at
   that the design's `Init` and steps read through no definition (`Flights == 1..2` beside a
   `MaxFlights` it no longer reads) are each refused by name.
   A size can still be read and checked less (`Flights == 1..(MaxFlights - 1)`, a budget met one
   early), so each model also says how many distinct states its design reaches with no bug planted
   (`states`), and a run that finds another number fails, saying both: what a model checks
   changes only with that number, in the diff, with why. The checker's version is pinned, so the
   count is the same on every machine.
8. Read every property the promise states. Each operator a promise the design instances defines
   must be read by a property the model lists (through any definition, on down), or be named in
   the model's `unread` with why it is left out (a promise shared by two designs, each checking
   its part: `Waits` and `Whole` split `StalePromise`). A waiver of an operator a property reads,
   or of none, is refused. So a model cannot drop a promised property together with its planted
   bug and still pass.
9. Plant a bug for every property, and, for a design that owes anything, at least one that only a
   progress check finds (below). `pnpm formal` fails on a model without them.
10. If the design calls app code (a callback, a module's top-level code, a component, its effects,
    a later render), say what the app may do there. `APP_CODE`, in `src/run.ts` and apart from the
    model, lists the kinds of app code the design calls and the moves the docs let the app take in
    each (take a region off, put one back, touch one, navigate away). The run owns what each move
    does (`APP_MOVES`): a leave takes one region off the page and leaves the rest, a put back puts
    one on, a touch takes an armed wake to waking, a navigation takes every region off; a throw
    ends the app code and either fails it for good or runs it again, and a return ends it and fails
    nothing. The model never names a step, and never an expression: its `app_calls` names the
    design's variables that hold the app code running (`call`, a record of its kind, its attempt and
    its site), what the design keeps of failures (`failed`), each region's place (`page`) and each
    region's wake (`wake`), each refused by name unless it is a variable. The run writes every
    predicate over them itself, from the values `APP_CODE` lists (the idle kind, the attempt's
    field, a region's place on the page, a wake armed and waking): inside app code is the kind not
    idle, the site is the record past its attempt, the regions are the domain of `page`. So the same
    predicate holds for every region and every attempt, and no model can narrow where app code runs
    or where a move can start to some of them (a model that said "inside" only for one region, or
    only for first attempts, once let a design take a touch away from the rest). `limits`, by move, is the bound the model's sizes put on it (one
    leave in all), and `sizes` names the variables those sizes bound (`left`, `visit`, `life`,
    `renders` in `RegionWake`). The run checks:

- in every state where the app acts (inside app code, where any step of the app can be taken,
  or where nothing is busy), wherever a move can start, the app's own step takes it, with its
  effect and while the same app code still runs, exactly where the model's limit holds
  (`AppMay_<move>`, `AppWhen(r) <=> ENABLED <<App /\ effect /\ AppRunning' = AppRunning>>_vars`),
  and inside app code a throw and a return each have theirs. One rule for both sides: a design
  that narrows what the app may do, in its own code or at the top of a task (an `AppActs` false
  inside a mount, a `Fires` never taken inside app code, a leave refused while its region wakes,
  a navigation only inside app code, a component that can never throw), fails by the move's
  name; a limit of sizes alone that refuses more than a spent size (a leave in a region's last
  lifetime, a put-back into a lifetime that has not ended) fails by the move too; and a throw or
  a return, always possible, never stands in for a move. `life` is among `RegionWake`'s sizes
  because a put-back spends a visit only when it starts a new lifetime; this rule keeps a limit
  that reads it to exactly that;
- each kind of app code `APP_CODE` lists is reached (`NeverInAppCode_<kind>`,
  `~(AppInside /\ AppKind = k)`, must fail), and each move can start somewhere inside each kind
  (`AppMayReach_<move>_<kind>`, must fail): a design that never calls some app code, or a limit
  that never holds there (`FALSE`, or one narrowed away from a kind), cannot pass by holding of
  nothing;
- a move `APP_CODE` lists that the run gives no effect, a limit on a move it does not list, a
  limit that reads any variable but a size (through the design's definitions, so a variable
  that tracks the app code running, like a waking region's `wake`, cannot narrow a move), a
  size that is no variable or is one of the four app state variables (`call`, `failed`, `page`,
  `wake`: the app code running, its failures, each region's place and its wake), and a model
  that calls app code `APP_CODE` lists nothing for (or the other way round) are refused by name.
  A definition's body runs to the next definition or module-level unit, so one written from the
  start of a line is read all the same.

A design that needs a machine's states and steps reads its generated module: set `over` to the
module's name and the design gets `States`, `Initial` and `Steps(s)` from it. The waits design
reads stage's.

## What a module may be written in

The run's own checks read a module's text, and the checker parses it. Where the two could read one
text two ways, a design could hide a definition from the run. So `scan_module`
(`internal/formal/src/run.ts`) reads every module a run reads, character by character, before any
other check, and refuses what it is not sure of, by module, line and reason.

- Ignored, as the checker ignores them: `\*` comments, at the start of a line or after a space or a
  tab, and what a `"..."` string says.
- Refused, comments and strings: block comments (`(* ... *)`), `\\*` and `/\*`, a `\` in a string, a
  string that goes past its line, letters past ASCII outside a comment, and control characters
  other than tabs and line feeds (so no CRLF and no byte order mark).
- Refused, modules: words before the header or after the end, and a module inside a module.
- Refused, definitions: any whose name, parameters and `==` are not together at the start of one
  line, one to a line (one in a `LET` is indented, never at the start of a line); `LET` or `IN` as
  a field's name; `EXTENDS`, `VARIABLES`, `ASSUME` and the like anywhere but at the start of a line;
  and an `INSTANCE` at the start of the line after its `==`.

`scan-module.test.ts` holds it to the checker: thousands of random modules from one seed, and on
each one the scan reads, the run finds a definition exactly where the checker does.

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
never reads `Bugs`; each is refused by name (a comment or a string that names one reads nothing:
"What a module may be written in", below).
A bug is planted in a step, never in a property:
a property that reads `Bug`, itself or through any definition it reads on down (into the promise
it instances too), is refused by name, with the definition that reads it. Such a property would
hold of nothing in the design's own run (`Bug("x") => ...`), so the design could break it unseen
while the bug's own run still caught it. Each planted run starts from the design's own initial
states: the run checks, by meaning, that every initial state with the bug planted is one of the
design's with no bug (`StartsAsTheDesign`, the design instanced with `Bugs <- {}`, over `Init`
alone), however `Init` reaches `Bug`, and fails a planted run with no state to start from. An
`ASSUME` or an `Init` that fails only with the bug planted fails the run as what it is, never as
another start. A run
with no bug that finds no state fails too, since it checks nothing.

A planted bug changes what a step does (a value it sets, a branch it picks) or takes a step away;
it never lets a step be taken where the design with no bug planted cannot. Otherwise the design
could hide a way it goes behind a bug: a fetch that only ever fails with a bug planted leaves the
design's own failures unchecked, and a property about them holds of nothing. The run reads each
step `App` and `OwedBy` name (each call of a definition, at each value of what it ranges over:
`Lands(o[2], outcome)` at `<<1, "failed">>`) and holds the design to two rules, in its own run:

- `bug_adds_step`: in every state the design reaches, a step that reads a planted bug and can
  change the state with that bug planted can be taken with no bug planted too (an owed step
  changing the state; an app step at all, since a call the design ignores is still a call the app
  makes). A planted run starts in the design's states, so the first step it takes that the design
  cannot is found there. A bug that first changes a value, then enables a step only in states the
  design never reaches, is past it.
- `never_taken`: each step, at each value, is taken somewhere in the design's own run (an owed
  step changing the state; an app step at all). So no step is there only for a planted bug, and no
  value of one is narrowed away by a guard of its own.

A guard, a range or an argument on the way to a step in `App` or `OwedBy` reads no planted bug (a
bug is read inside a step), and a range reads no state (a step is told apart by values the state
does not change); each is refused by name. A step that goes some way only where a guard of its own
narrows it (it fails only on the first try) is past what the run can tell, and so is a bug that
first changes a value and only then opens a step in a state the clean design never reaches; both
are bounded by the model's pinned state count (`m.states`) and its rig, not by a per-step
state-count pin (no pinning test; per-step pins were denied), and both limits are superseded as
models port to `anumana`. The promise's properties and review hold them meanwhile.

A bug whose `breaks` is `DEADLOCK` leaves the design stuck: its run checks `GoesOnOrRests` alone
and must find it broken. Plant one where a stuck state can be written (a move or close that never
returns, a turn or a line that never moves). Every model that owes anything needs a bug that only
a progress check finds: it leaves the design stuck or breaks a liveness property, and the run
checks it against every safety property (the model's invariants and action properties, and
`BusyWhileOwed` and `OnlyTheAppStartsWork`) and finds them all holding. Each such bug must also
break `WhatStartedEnds` (under the property's own fairness, for one in `fair_only_on`): a stuck
state or an endless loop the bug makes is one where something stays busy. So a `Busy` narrower
than the work, which would let that state rest, fails the run by name, wherever a planted bug
reaches. The `test/run-*.test.ts` files hold the runner to this: for every design that owes anything, a
`Busy` that is never true and one that is always true fail the run; a step that changes nothing
added to `App` changes no verdict (checked over the fewest-state model for each way the run differs
by model, `EVERY_WAY`, so its cost does not grow with each model added); a mailbox that never takes one handler back fails both by its
liveness and, with that taken away, by `GoesOnOrRests` alone; a close that goes round for ever
fails by `WhatStartedEnds` with Scope's own liveness taken away; a queue whose deadline timer
never fires fails although every holder releases; two owed passing work back and forth for ever
fail `OnlyTheAppStartsWork`; a `Busy` copied from the guards of what is owed fails, by name where
a planted bug shows the stuck state it hides; a design whose `Fires`, `Leaves`, `Connects` or
`NavigatesAway` is never taken inside app code (a throw or a return still is), a leave refused
outside app code while its region wakes, a navigation taken only inside app code, a leave inside app
code that takes every region off, a move the run gives no effect, a limit that never holds or is
narrowed away from one kind of app code, a limit of sizes alone that refuses where the design's
own app step can still move, a limit through a definition written from the start of a line, and a design that never runs one kind of app code each
fail by name; and fairness or a `Spec` written
in a design,
fairness written in `Prelude`, a `Rests` written in a design or in a module it extends (however
it is spaced), a `Busy` that reads `ENABLED`, `fair_only_on` over all of `Owers`, and
`Owers == {}` with no `owes_nothing` are each refused by name.

## Rigs: the code walked along a design

A model checks the design. A rig checks that the code is the design. It is a Vitest browser test
that drives the real runtime one step of the design at a time, along every step of the design's
state graph, and after each step compares what the code shows with the design's state.

- `src/graph.ts` asks the checker for the graph (`PrintT(ToJson(...))` on every state it finds
  and every step it takes), so the graph is the checker's own, never a second reading of the
  design. `walks` covers it: walks from the start that, between them, take every pair of steps
  one right after the other (so every step too: 1-switch coverage, Chow 1978), each ending in a
  state the rig says is a rest (nothing of the code's half done), so the next walk starts clean. A
  bug that needs step A then step B is found on purpose, not by luck. `coverage` counts the steps
  and pairs a plan walks, and `test/walks.test.ts` holds every rig to all of both.
- A model's `rig`, in `src/models.ts`, is its rig; `src/rigs.ts` draws the rigs' plans. A rig's
  sizes are smaller than its model's: the model checks thousands of states in a second, the
  browser takes each step for real.
- The browser test reads the plan through a browser command (`formal_rig` in
  `packages/core/vitest.config.ts`, drawn in one worker thread for the run, `src/rig-worker.ts`: a
  graph takes seconds, the test runner's own thread serves every test's modules, and a graph drawn
  once is kept for every plan after it; a plan drawn is kept on disk too, in
  `node_modules/.cache/ogygia-formal-plans` or `OGYGIA_FORMAL_PLANS`, named by a hash of the whole
  formal area and of what was asked, and CI keeps that folder between runs, so a run over the same
  area draws no graph), and turns each step of
  the design into what the app or the
  code does: put a region on the page, take it off, touch it, change a value its live island reads,
  let its module land (each entry waits on a gate the rig opens), give it its turn. Every piece of
  app code the design calls is the rig's own code, run by the runtime: the entry's top-level code
  (each lifetime's entry is a module of its own, `/@formal-rig/<gate>.js`, served as written by
  `formal_rig_entries` in `packages/core/vitest.config.ts`, past Vite's transforms), the
  component's code, its effects and its later renders (`RigProbe.svelte`, through `rig-hooks.ts`).
  Inside each, the rig takes the app's steps the design takes there, and returns or throws as the
  design does. App code the runtime
  runs where the design runs none (a mount off the page, effects of an island the design let go) is
  a difference, so a real mount the design does not have is seen.
- The rig acts only where the design is quiet (no app code running, no microtask queued). It
  compares the code with the design after each of its own acts at once; inside app code, as it
  starts and after each of the app's steps; once the app code returns, in a microtask queued as it
  starts (so after the effects Svelte queued as hydrating began, and before anything the app's
  code queued: the state the design is in before its checkpoint); and where the design is quiet
  again, once the code settles (up to a second). Each walk ends with a quiet wait (a few tasks and
  a timer), then a last check, so a move the code makes after the last step is seen.
- So the rig compares at the points it can observe: where the design is quiet, and inside app
  code. The owed microtask steps between them (a checkpoint, a module's answer taken, a wake
  settling) are not compared one by one; only their end is, in the check once the code settles.
- What it compares comes from the runtime's rules tier, which folds out of production:
  `note_region` / `region_now` (a region's life and wake, and whether it holds its island) in
  `packages/core/src/runtime/rules.ts`, and in `schedule.ts`: `hold_turns` / `give_turn` (the drain
  gives no turn but the one the rig names, through its own bookkeeping, so a turn comes exactly
  where the design takes it), `turn_waiting` and `turn_loading` (a turn asked for, and code in
  flight holding the islands below the fold, compared once the code settles), and in
  `load-scheduler.ts`: `hold_slots` / `give_slot` (the downloads line starts none of the rig's
  entries' slots but the one the rig names, so a slot comes exactly where the design takes it) and
  `slots_of` (each lifetime's slots waiting in the line and the places it holds, compared once the
  code settles). Moves are counted
  with `observe()`. Islands mounted and let go are counted by the probe itself, per lifetime: its
  effects count a mount, and its own teardown (`$effect.pre`'s cleanup, run when Svelte unmounts
  it) counts each island let go, compared with the design's `app` going from true to false (and a
  component that returned off the page, let go at once), so a teardown that drops the island
  without unmounting it is seen. A failure is said when the console has an `OgygiaError` with the
  code `island_hydrate_failed` or `island_load_failed` whose link names that lifetime's entry
  (another code, such as `interaction_hydrate_failed`, never stands in), and a failed re-render
  when it has `region_rerender_failed` naming it, each counted per lifetime and by code, so one said
  twice, or said with the other code, is seen. The rig's realm hears the hooks, held to these
  rules (from the plugin docs' table of hooks, `18-core/01-plugins`), per lifetime:
  `regionMount` ("a region's component started") once as its wake goes to `waking`;
  `regionFailed` ("a region failed to hydrate") once each time its wake goes to `failed`;
  `regionHydrated` ("a region hydrated") once as its wake goes from `waking` to `awake`, and so is
  the `ogygia:hydrated` event the region sends then, and the region carries `data-hydrated` from
  the first such step on, never for a wake that fails; `regionUnmount` ("a region's component left
  the page") exactly once for each `regionMount`, as the wake it started is over: its wake goes from `waking` or `awake` to anything but `awake` (a failed wake or a failed later
  render, right after `regionFailed`; a teardown of a lifetime that wakes or is awake). Beside the
  design, the rig holds the code's own counts to that pairing at every check: per lifetime, one
  `regionMount` still owed while its wake is `waking` or `awake`, none otherwise, so an unmount
  dropped or told twice is seen where it happens. The code's mounts told less unmounts told, per
  region, are compared with the design's own `hooked` too, so a design that keeps a mount owed
  (`failed_keeps_mount`) is told apart from the code. A throw of the island's effects or of a
  later render lets its island go at once (its boundary takes the markup away: the probe's teardown
  counts it then, and nothing more when the island is taken down). What the region holds is
  compared at every check with the design's `markup`: `server` is the server
  render exactly as the parser gives it back (only the anchor pairs a hydrate in flight wraps it
  in are let through), `island` the live probe alone (adopted or rendered afresh), `gone` no
  element and no text: the server's from the
  start of each lifetime, the island's once it mounts, gone once a boundary takes it or a teardown
  or a component that returned off the page lets the island go, gone while Svelte's client render
  (the third attempt) runs, and the server's again once that throws too. Any other warning than those of a component the design throws in (Svelte's
  failed hydration, the runtime's `hydration_discarded` naming the strict attempt's throw) is a
  difference, so Svelte's warning for an island unmounted twice is seen. Once every walk ran, the
  drain is let go and must have no turn left to give.
- Of HydrateDrain, the rig covers what giving a turn does (the drain's own `retire`, `stop_loading`
  and `stop_snapshot`, and a teardown dropping a region's turns), never the drain's order: which
  turn it gives first, one per task, and its timers are HydrateDrain's rig's alone.
- A step the code cannot take as the design does fails the test, with the walk, the step and both
  states. Decide from the docs which one is wrong: the code (a real bug, proved first, below) or
  the design (fix it, and say why in the PR).

The table is written from the models (`internal/formal/src/models.ts`) by
`node internal/formal/src/rig-table.ts --write`, a row per rig, so a design that goes takes its row
with it; `internal/formal/test/rig-table.test.ts` fails while it holds any other.

| Design            | Rig test                                                          | Sizes                                                      | States | Steps | Pairs  | Walks |
| ----------------- | ----------------------------------------------------------------- | ---------------------------------------------------------- | ------ | ----- | ------ | ----- |
| Scope             | `packages/machine/test/formal-scope.node.test.ts`                 | 4 scopes, 2 cleanups                                       | 6110   | 11205 | 24487  | 5446  |
| ScopeHolds        | `packages/machine/test/formal-scope-holds.node.test.ts`           | 1 scope, 3 holds, 1 task, 1 cleanup                        | 13429  | 34412 | 102773 | 20373 |
| Flights           | `packages/machine/test/formal-flights.node.test.ts`               | 1 caller, 2 flights, 2 tries (2 callers: `bug_sizes`)      | 531    | 1490  | 3181   | 1509  |
| FlightsRoom       | `packages/machine/test/formal-flights-keys.node.test.ts`          | 2 keys, a max of 2, 1 caller (3 keys: `bug_sizes`)         | 603    | 3152  | 15242  | 4479  |
| FlightsWorld      | `packages/machine/test/formal-flights-keys.node.test.ts`          | 1 key, 1 world key, 1 caller                               | 111    | 482   | 1762   | 1     |
| Stage             | `packages/machine/test/formal-stage.node.test.ts`                 | 3 steps given                                              | 2618   | 3979  | 5664   | 1327  |
| World             | `packages/machine/test/formal-world.node.test.ts`                 | 3 keys, 2 kept, 3 moves                                    | 585    | 584   | 576    | 512   |
| Cache             | `packages/machine/test/formal-cache.node.test.ts`                 | 4 keys, 2 pinned, a max of 2, 3 values, 1 stamp            | 5518   | 19869 | 61432  | 30018 |
| CacheNotices      | `packages/machine/test/formal-cache.node.test.ts`                 | 3 keys, a max of 2, 3 values                               | 9581   | 14392 | 22296  | 4772  |
| Registry          | `packages/machine/test/formal-registry.node.test.ts`              | 2 owners, 2 adds                                           | 2302   | 7448  | 22962  | 7213  |
| KeyedRegistry     | `packages/machine/test/formal-registry.node.test.ts`              | 2 owners, 2 keys, 3 sets                                   | 6484   | 15796 | 33018  | 12064 |
| Policy            | `packages/machine/test/formal-policy.node.test.ts`                | 4 tries, waits of 0 then 2, a deadline of 7 ticks          | 223    | 280   | 301    | 218   |
| Queue             | `packages/machine/test/formal-queue.node.test.ts`                 | 2 jobs, 1 place                                            | 554    | 1133  | 2392   | 900   |
| QueueRules        | `packages/machine/test/formal-queue-rules.node.test.ts`           | 2 jobs, 2 places, a window of 1, 1 yield that throws       | 2993   | 5839  | 10508  | 3635  |
| Outbox            | `packages/machine/test/formal-outbox.node.test.ts`                | 2 items, 2 tries                                           | 1466   | 2996  | 6596   | 3512  |
| OutboxRetries     | `packages/machine/test/formal-outbox-retries.node.test.ts`        | 2 items, 2 tries, 1 send each (2: `bug_sizes`)             | 1474   | 2488  | 4720   | 1720  |
| Lock              | `packages/machine/test/formal-lock.node.test.ts`                  | 3 owners, 3 takes or seizes, 3 asks (4: `bug_sizes`)       | 5338   | 15690 | 43008  | 15039 |
| Mailbox           | `packages/machine/test/formal-mailbox.node.test.ts`               | 2 handlers, 1 wait each                                    | 1492   | 2651  | 4264   | 1646  |
| MailboxWaits      | `packages/machine/test/formal-mailbox.node.test.ts`               | 2 handlers, 1 turn wait each, 1 wait outside a turn        | 11060  | 47367 | 164948 | 58058 |
| RegionWake        | `packages/core/test/browser/formal-region-wake.test.ts`           | 2 regions, 2 visits, 1 leave and 1 render again in all     | 31312  | 50291 | 80666  | 13799 |
| RegionHole        | `packages/core/test/browser/formal-region-hole.test.ts`           | 2 addresses, 2 visits, 3 fetches, 3 tries, 1 arrival       | 17409  | 36567 | 66963  | 28403 |
| LiveTick          | `packages/core/test/browser/formal-live-tick.test.ts`             | 2 addresses, 2 data versions, 2 stamps, 2 visits, 1 island | 1360   | 3037  | 6278   | 3160  |
| PageRetry         | `packages/core/test/formal-page-retry.test.ts`                    | 2 holes, 3 tries, a budget of 3                            | 2573   | 9434  | 28126  | 11974 |
| IslandCodeLoad    | `packages/core/test/formal-island-code-load.test.ts`              | 2 islands, 2 asks, 2 rounds, 1 deploy (2: `bug_sizes`)     | 54574  | 91247 | 151126 | 60274 |
| HydrateDrain      | `packages/core/test/formal-hydrate-drain.test.ts`                 | 2 regions                                                  | 2041   | 8762  | 42122  | 14948 |
| KeptFacts         | `packages/core/test/formal-kept-facts.test.ts`                    | 1 visitor, 1 write, 1 page view, a keep of 1 tick          | 470    | 3175  | 21454  | 2723  |
| RenderCache       | `packages/core/test/formal-render-cache.test.ts`                  | 1 session and none, 2 calls, a cache of 2 renders          | 540    | 840   | 1126   | 792   |
| FlagDecide        | `packages/flags/test/formal-flag-decide.test.ts`                  | 2 visitors and nobody, 1 chain of 1 read                   | 3402   | 6774  | 10964  | 4618  |
| PageLookup        | `packages/core/test/formal-page-lookup.test.ts`                   | 3 lookups, 1 place (and 2, 2), each walk twice             | 584    | 1260  | 2370   | 987   |
| DevServers        | `packages/compiler/test/formal-dev-servers.test.ts`               | 1 plugin, 2 servers, 1 build                               | 169    | 845   | 4432   | 647   |
| ImageBuildEnd     | `packages/image/test/formal-image-build-end.test.ts`              | 2 app builds, 1 edit                                       | 2186   | 3206  | 4677   | 1319  |
| ContentCollection | `packages/content/test/formal-content-collection.test.ts`         | 2 visits, 1 edit, 1 drop or end, 1 failure                 | 898    | 1888  | 3365   | 1184  |
| BatchStream       | `packages/core/test/formal-batch-stream.test.ts`                  | 2 holes in one batch                                       | 123    | 184   | 246    | 163   |
| LateStream        | `packages/router/test/formal-late-stream.test.ts`                 | 1 page chunk, 2 late regions                               | 2388   | 4435  | 6887   | 4576  |
| VaryTree          | `packages/core/test/formal-vary-tree.test.ts`                     | 2 requests, a cap of 2 renders, a ttl of 2 ticks           | 28717  | 55177 | 99831  | 29241 |
| StoredPage        | `packages/postrender/test/formal-stored-page.test.ts`             | 2 GETs of 2 values, 1 clear                                | 7620   | 13507 | 24014  | 6392  |
| TagIndex          | `packages/postrender/test/formal-tag-index.test.ts`               | 2 sources, 2 GETs in turn, 2 clears by source              | 14841  | 40086 | 103334 | 31275 |
| CookieCarry       | `packages/core/test/formal-cookie-carry.test.ts`                  | 2 names, 2 domains, 2 writes, 2 answers, 1 state           | 7917   | 15188 | 23340  | 13728 |
| Vary              | `packages/core/test/formal-vary.test.ts`                          | 2 requests, 5 kinds of read, 1 or 2 owners                 | 2892   | 19508 | 129108 | 30517 |
| Verdict           | `packages/core/test/formal-verdict.test.ts`                       | every answer the design sets up, one step each             | 19872  | 9936  | 0      | 9936  |
| View              | `packages/core/test/formal-view.test.ts`                          | 1 request, its records delivered, lost or not              | 174    | 172   | 132    | 88    |
| FirstVisitRace    | `packages/flags/test/formal-first-visit-race.test.ts`             | 2 requests of 2 reads each                                 | 1297   | 1974  | 3068   | 920   |
| BatchAsk          | `packages/flags/test/formal-batch-ask.test.ts`                    | 2 reads, of a remote, a local and no adapter               | 191    | 229   | 292    | 143   |
| ExperimentFloor   | `packages/flags/test/formal-experiment-floor.test.ts`             | 1 experiment beside a lane member, edge and origin         | 2036   | 22748 | 261644 | 24300 |
| StoredAssignment  | `packages/flags/test/formal-stored-assignment.test.ts`            | 2 modules, 1 stored entry, a rotation and a revision       | 1840   | 4764  | 12996  | 4286  |
| Navigation        | `packages/core/test/browser/formal-navigation.test.ts`            | 2 pages, 4 steps of the visitor's                          | 1448   | 3582  | 6918   | 3273  |
| RewriteScan       | `packages/rewrite/test/formal-rewrite-scan.test.ts`               | 7 pieces of markup, 3 elements deep                        | 3476   | 6851  | 12571  | 5305  |
| SignedHop         | `packages/federation/test/formal-signed-hop.test.ts`              | 1 call, 2 deliveries, a memory of 1, 2 ticks               | 343    | 1405  | 3204   | 1940  |
| PeerMount         | `packages/federation/test/formal-peer-mount.test.ts`              | 2 reads, 1 change of the peer, 1 origin, no POST           | 2124   | 9149  | 33100  | 15413 |
| ThawNotices       | `packages/federation/test/formal-thaw-notices.test.ts`            | 2 peers, 4 tries                                           | 741    | 1937  | 5496   | 1437  |
| DeployThaw        | `packages/federation/test/formal-deploy-thaw.test.ts`             | 2 peers, 10 rounds                                         | 893    | 1445  | 2115   | 550   |
| EdgeWalk          | `packages/postrender/test/formal-edge-walk.test.ts`               | 2 visitors, 1 deploy, 1 content change, 1 seeker           | 4073   | 17536 | 81218  | 10134 |
| PageFresh         | `packages/postrender/test/formal-page-fresh.test.ts`              | 2 processes, 1 edge of each aging, 1 change, 3 ticks       | 7620   | 34442 | 147238 | 40914 |
| KvsPublish        | `packages/postrender/test/formal-kvs-publish.test.ts`             | 2 processes, 1 deploy, a repair each way, 1 sweep          | 5247   | 13034 | 30501  | 8579  |
| PeerProbe         | `packages/federation/test/formal-peer-probe.test.ts`              | 2 GETs, 1 timer, 1 caller's signal (fixed by design)       | 253    | 313   | 415    | 227   |
| PeerEndpoint      | `packages/federation/test/formal-peer-endpoint.test.ts`           | 2 origins, 1 renewal each                                  | 241    | 254   | 253    | 127   |
| ScrollHold        | `packages/core/test/browser/formal-scroll-hold.test.ts`           | 2 islands above the saved place, 2 page heights            | 307    | 901   | 2336   | 977   |
| History           | `packages/core/test/browser/formal-history-forks.test.ts`         | 2 pages, 5 steps of the visitor's or the app's             | 7794   | 11372 | 15946  | 12958 |
| HistoryPlace      | `packages/core/test/browser/formal-history-place-forks.test.ts`   | 5 steps of the visitor's or the app's                      | 9116   | 17689 | 33844  | 18116 |
| SoftRefresh       | `packages/core/test/browser/formal-soft-refresh-forks.test.ts`    | 2 pages, 2 refreshes, 2 navigations                        | 2964   | 4690  | 7498   | 2672  |
| FormContinuity    | `packages/core/test/browser/formal-form-continuity-forks.test.ts` | 2 pages, 2 values typed, 2 navigations                     | 1566   | 5028  | 13818  | 5358  |
| PageSheets        | `packages/core/test/browser/formal-page-sheets-forks.test.ts`     | 2 pages, 2 navigations, 1 deferred region                  | 334    | 658   | 1128   | 488   |
| DevtoolsDock      | `packages/core/test/browser/formal-devtools-dock-forks.test.ts`   | 2 pages, 2 tabs, 3 clicks, 1 finding, 1 navigation         | 358    | 864   | 2006   | 594   |

The server's rig, KeptFacts, runs in Node, in core's `node` project: the code it walks is ogygia's
handle and the page render's kept facts, which need no browser. Its plans are drawn in the test
itself (its graph and its walks take about 1 s). Each step is a request
through the handle (a page render whose response waits at a gate, a write that waits likewise, a
hole alone, a batch whose holes all carry one version, batches whose holes carry two, a remote
call that carries one), the visitor's data changing, or the fake clock moved to the keep time
since the last page render answered; each ask is made a millisecond short of the keep time since
the first page render that answered in its tick, so a keep a millisecond short or long of the
changelog's 5 s differs. A hole asks with the version its page render wrote into its HTML (one no
render wrote yet is forged), never one the rig works out the way the code does. After each step it
asks the code's store for every visitor's facts at every version (`KeptFacts.at`, which drops
facts out of date as the design's next ask would) and, after an ask, compares what the hole
rendered and how many lookups it made. `OwnVisitor` and `ItsVersion` hold with flags in loads: a
page-facts lookup re-runs the loads in a `lookup` chain of the same visitor (same identity, same
sticky values), and `lookup` is never a view. Its sizes hold one visitor, so every pull request's `check`
walks it in about a second. Two visitors (one writes: `Writers`, as two writers make a graph too
large to walk) are the `bug_sizes` of `by_version_alone` and `write_moves_all`, so the walks from
where those fork see code that drops the visitor from the address or moves every browser. Those
walks run in `formal-rig`, and the code they drive (`kept-facts.ts`, `render-page.ts`, `hooks.ts`)
is that job's input (ci-plan-inputs.ts `formal_rig_input`), so a pull request that changes it walks
two visitors. Its forks and its walks told apart (`formal-kept-facts-forks.test.ts` and
`formal-kept-facts-apart.test.ts`, together about 30 s) run in the `formal-rig` job (the forks in its
first part, the walks told apart in its fourth), beside the browser's, and are left out of every
other run as theirs are.

The render cache's rig, RenderCache, runs in Node beside it and walks the real `cached_render`. Each
call is the rig's own, with a signal and a report of its own, and its render waits at a gate the
rig opens with the design's outcome (it rejects as its signal aborts, as the endpoint's render gate
does). A render that reads the visitor reads a cookie through the open read set. Each render's
HTML is a string of its own length (half the cache's 64 MB, less its call's number, so two fit;
one too heavy is longer than the whole cache), shared slices of one run of text, so what a call got
is told by identity at no cost. Time moves as KeptFacts' rig moves it: each ask a millisecond short
of the ttl since the first render kept in this tick, a tick to the ttl since the last. After each
step it compares what each call holds (pending, its HTML, null, a render's throw, or its own
signal's reason), what it was told, how many times each call's render ran and, for a flight's
render, whether its signal aborted, and what `render_cache_get` gives for every session. Its sizes
(one session and none, two calls) walk in about 2 s on every pull request; three calls and two
sessions are the `bug_sizes` of `unbounded` and `evicts_newest`. Its forks and its walks told apart
(`formal-render-cache-forks.test.ts`, `formal-render-cache-apart.test.ts`, about 30 s, most of it
drawing plans) run in the `formal-rig` job (the forks in its first part with KeptFacts', the walks
told apart in its fifth).

The flags' rig, BatchAsk, runs in Node in the flags' own tests and walks a real session
(`packages/flags/src/session.ts`): its batch machine per non-local adapter, its budget and its end.
Each walk defines a fresh instance with a remote adapter that handles the `h` names (its calls wait
on gates the rig opens with the design's answer or failure), a local adapter that handles the `l`
names, and nothing for the `u` names. Read i of the design's flag n reads member `n<i>`, so every
read is its own query (the memo joins reads of one name; the design has none). A tick is the
session's scheduled move, run by advancing the fake clock by 0; the budget's timer is fired by
calling the session's own `spend` (the tick is due first on the clock, and the design lets the
budget fire while a batch collects); the end is the request's end. After each step it compares each
read's state, the batch a waiting read waits in (the one whose call is out, or the one
collecting), how it was decided and whether it was asked, the calls the adapter got and their
sizes, whether a call went out after the budget, the contexts resolved for reads no adapter handles,
whether anything was decided after the end, and the budget's state. `tick_lost` is `unseen`: it
only takes the tick's step away, so no walk has a step the design without it lacks. Its forks and
its walks told apart (`formal-batch-ask-forks.test.ts`, `formal-batch-ask-apart.test.ts`) run in
the `formal-rig` job's fourth part.

The flags' other four rigs run in Node in the flags' own tests too, each with a real instance
behind `testRequest` and the fake clock, and their forks and walks told apart run in the same part
(but ExperimentFloor's: below).
ExperimentFloor's (`formal-experiment-floor-rig.ts`) declares an experiment beside a second member
of its layer under an instance holdout, again at every step from the step's weights, traffic,
holdout and clock, and finds for each of the design's keys a real id whose hashes put it where the
design does. It compares every key's decision and how it was made, `decidePure`'s, the key a
request is bucketed on, each key's lanes, whether the member is pure, and what `checkSplit` says
against the catalog before the step (the catalog carries each member's weights and holdouts, so a
holdout raised or a weight other than the last moved is said). A first visit at a site is core's
real handle minting `og-vid` under the design's rule as a render reads a pure member, at origin,
and postrender's edge walk over a node keyed on `og-vid`, at the edge; it compares whether an id
was minted and whether the edge's record names it. No planted bug is `unseen`. Its forks and its walks told apart are too long for one part, so they run beside the vary tree rig's (e2e.yml `formal-vary-tree-rig`, Node only, whenever `formal-rig` runs), each of that job's four parts taking every fourth planted bug, one test each, with each bug's plan kept on disk; its walks at its own sizes (about six minutes) run in that job's third part, not in the flags' `check`. StoredAssignment's (`formal-stored-assignment-rig.ts`) drives `og-a` through a
session's persist, the edge's `readEntry` and `decidePure`'s source form, and the instance's
members load over two declaring modules it evaluates when the design imports them (B's may await
`catalog()`); it compares the cookie (its signer, entries, revisions, weeks), each module's
evaluation, B's wait, the load and what the last request decided and the edge read. Its sizes hold
one entry's key and leave the week out; `catalog_waits_route_first` is `unseen`, as it only takes
the load's expiry away. FlagDecide's (`formal-flag-decide-rig.ts`) runs chains over `overrides()`,
`carried()`, a held vendor and `stored()`, a world being an instance, and compares each chain's memo,
reads, vary notes, vendor calls, persist, exposures and every browser's `og-a`. Its sizes are one
chain of one read; the bugs only a second read or a second chain shows are told apart at
`bug_sizes` of two, and `deadline_never_fires` is `unseen`, as it only takes the timer's step away.

FirstVisitRace's (`formal-first-visit-race-rig.ts`) drives core's real handle, with a real instance
as its one vary owner, through one browser's racing first requests: a send starts a request with
the jar's cookies and holds its render open, a read is `decisions` of a pure flag (hashed from
`og-vid`) and a sticky one a local vendor answers, an answer is core's answer path, and a receive
keeps the answer's Set-Cookie lines. The ids core mints are the rig's (its `randomUUID` asked from
core's browser id mint), the k-th one hashing to the design's `Hash(k)`, so a design id and a code
id stand for each other. It compares the ids minted, the jar, and each request's cookies, id,
decisions, renders and persisted lines; every planted bug is told apart.

The compiler's rig, DevServers, runs in Node too, in the compiler's own tests: the code it walks is
the `ogygia()` plugin's dev hooks, called the way Vite calls them (`config`, `configResolved`,
`configureServer`, a server's HTTP server closing or Vite ending its environments' bundles, the load
hook with a server's environment, `watchChange`), on a small app in a temp dir, with fake dev
servers. A read runs the `fn_manifest()` the loaded server module holds, with the compiler's og.$
factories spied to name the compiler asked by its Kit base (`/<plugin>-<build>`), so a read of a
compiler made before is seen. After each step it compares the bridges on `globalThis` with the
design's. Its walks at the rig's sizes, its walks from where each bug forks (two plugins and two
builds in all, two builds of one plugin, so a read lands while its config runs again, or three
servers, so a late load has an older and a newer open server to pick from) and its walks told apart
are few (about 43,000 steps, 4 s in all), so the one test file `formal-dev-servers.test.ts` runs
them all in the compiler's `check`, on every pull request, and the compiler's `check` reads the
formal area (its `turbo.json`).

The stored page's rig, StoredPage, runs in Node in postrender's own tests: the code it walks is
postrender's page lookup and write (`packages/postrender/src/postrender.ts`) through core's real
handle (as `harness.ts` drives it), over core's vary store (`vary-store.ts`, `vary-commit.ts`):
the walk, the flights, the tickets, the fence and the commit. Each walk builds a fresh app over a
store of the rig's own whose page reads one vary, `f`, from a cookie. Every call it gets is held:
the rig lands it (a get reads, a put writes under the memory store's `ifOlderThan` rule, an evict
deletes) and answers it later, each at the design's own step, so a walk's read can land before a
take-back and answer after it. A walk's leaf read is sent as its root read answers, and the rig
lands it in the same step, as the design does. A request's render waits on a gate the rig opens at
the design's step and renders the version the clears started so far make; the commit's reads of
the root answer at once, and its second evict lands at once, both inside the step that sends
them. A clear is postrender's `evict({ path })`. Fake timers move the clock a second a step, so a
leaf's `written` and a ticket's `started` never tie. After each step it compares the calls held
(each request's reads, puts and evicts, and the clear's evict), whether each request's render is
running, how each was answered (the version it got and whether it was of its own value), what the
store keeps (the node, and each leaf's version and value), the clears answered, the tickets
running, the flights out (counted: the design's keys and the store's are not one to one) and the
evicts running, and any warning. A request's answer is seen when its render ends, before its
commit: the design hands it over at its ticket's end, so the rig compares it with the design's
then. `joiners_hang` is `unseen`: from where it forks no walk reaches a rest at one clear. Its
walks (6392 walks, 100278 steps, about 40 s) run in postrender's `check` on every pull request,
which reads the formal area (its `turbo.json`); its forks and its walks told apart
(`formal-stored-page-forks.test.ts`, `formal-stored-page-apart.test.ts`: 4544 walks and 68764
steps from the forks, and nine planted bugs told apart, about 40 s) run in the `formal-rig` job's
third part.

The page freshness rig, PageFresh, runs in Node in postrender's own tests: two origin processes,
each `postrender()` through core's real handle over one backend they share (its calls atomic, as a
region's shared backend is), so the vary store, `FRESH`, the refresh flight and the region's lease
(`meta` `ifAbsent`), the grants, the evict and its two purges are the code's. An edge that ages
from `read` is the real Cloudflare half (`cloudflare().fetch`) over an emulated Cache API, which
learns the page's nodes from origin before the walk; one that ages from its own put is a cache
that keeps what core's verdict grants. One tick of the design is `CLOUDFLARE_MAX_FILL_MS`. The
page's render is the rig's: it writes the content's version and the tick it read at, fails with a
500 or answers 404 as the design's `mode` says, and a refresh's render waits on a gate the
design's `RefreshEnds` opens; the edge's own refreshes reach origin at once and their answers are
held until the design's `FillLands`. Stand-ins: the purges' pacing is off (one walk's few purges
are within any CDN's rate), an end already past compares equal whatever tick it passed at, and
the edge that ages from its put forwards the key origin's own walk makes (`og-key`, from a first
answer's `og-chain`), as a CDN that keys on it does. After each step it compares origin's leaf,
the edge's copy, each process's refreshes, the lease, the edge's refreshes out, the second purge owed and the answer with the design's, giving the code
a real second to settle before a difference counts (a response's hashing runs off the event loop).
Each walk ends every process's timers. It found three bugs. A commit wrote a node only where none
was valid, so a leaf written late in its node's life outlived the node: once the node ended the
leaf could not be reached, and an outage inside its stale-if-error window answered the error
(core's commit now writes the node again when it would end before its leaf, and VaryTree says so).
A grant capped `ttl`, `swr` and `stale-if-error` each by the time left to `changesAt`, though they
follow one another, so a copy kept by its put could serve stale past the change (`remaining()` and
`absolute()` now cap each by what the earlier ones leave). An edge whose refreshes are unmarked
lost the `swr` span from its stale-if-error too, so it answered an outage with an error while
origin's own copy was still servable (`granted_fresh()` now grants that span as stale-if-error).
And the design was short of the code in five places, each now said: origin grants its
stale-if-error answer as every answer with a page; a request that must render on a process whose
refresh runs joins that refresh; a refresh that answers 404 evicts and purges as any 404; one that
ends past its own freshness is not stored; and origin answers the edge's own refresh as any request
(it renders when it holds no live page, and a 404 it answers deletes the edge's copy when it lands).
Two planted bugs it cannot see: `refresh_hangs` only takes steps away, and `double_age` moves
only an end already past at its sizes (a page is fresh for one tick); postrender's
`test/fresh.test.ts` checks the function's grant at any age. Its walks (644,147 steps, minutes),
its forks and its walks told apart
(`formal-page-fresh.test.ts`, `formal-page-fresh-forks.test.ts`, `formal-page-fresh-apart.test.ts`)
run in the `formal-rig` job's fifth part, not in postrender's `check`.

The tag index's rig, TagIndex, runs in Node beside StoredPage's: the code it walks is postrender's
page lookup and write (`packages/postrender/src/postrender.ts`) through core's real handle, over
core's vary store (`vary-store.ts`, `vary-commit.ts`: the ticket's commit, its fence, its evicts
again and the evict by tags), over a backend that is two real ones on one keyspace of the rig's own
(`test/redis-fake.ts`): its get and its evicts are the backend Valkey and Upstash share
(`src/backends/redis.ts`), and its put is the Workers KV backend's (`src/backends/cloudflare-kv.ts`,
index keys first, then the page), where a KV index key `og:t:<tag>\0<hash>` is a member of the set
`og:t:<tag>`. So Valkey's one-script put is not walked. The store is one process's (`shared:
false`): the evict marks other processes read are VaryTree's. The put's index keys and its page, a
take of a source's tag and each evict again of the page's resource are held: the rig lands each and
answers it, or fails it, at the design's step (the index keys land together, the put's first part;
the page its second); a get and every other call answer at once. A script runs through the fake's
copy of what it does, never the script's text: a change to the exported script's text passes the
rig (known limit, [#3088](https://github.com/ogygiajs/ogygia/issues/3088)). A GET's render waits on
a gate the rig opens at the design's step; it reads the source the design picks, at the version the
clears of it started so far make, and files that source's receipt as a source's wrapper does. A
clear is the page store's evict by the receipt's tag. After each step it compares where the GET
stands and its put's parts, what each GET was answered (a hit or a render, its source and version),
each clear's take and whether the clear answered, the evict again out, what the store keeps, which
sources' sets and whether the id's set hold the page, the tickets and the evicts running, and any
warning but what a failed put says (`postrender_store_failed`, `vary_commit_unproved`). A put whose
fence moved and that ends with its page landed is an answer or a failure alike in the design; the
rig takes one or the other on alternate walks. Its walks (31275 walks, 462713 steps, about 3
minutes) run in postrender's `check` on every pull request; its forks and its walks told apart
(`formal-tag-index-forks.test.ts`, `formal-tag-index-apart.test.ts`: 6288 walks and 88298 steps
from the forks, and eight planted bugs told apart, about 50 s) run in the `formal-rig` job's third
part with StoredPage's. `publish_unanswered` and `back_unanswered` are `unseen`: each only takes an
answer away, and the rig's own walks compare every clear's answer and the evicts running at every
step. Its `today` is empty.

The content collection's rig, ContentCollection, runs in Node in the content package's own tests:
the code it walks is `Collection` (`packages/content/src/collection-base.ts`), built in a module run
of the rig's own (`defineRun`), so starting that run again replaces it. Each walk builds a fresh
collection. Its source is the rig's: `init` and `refs` wait on a gate the rig opens with the
design's outcome (`refs` answers the version the source had when it was called), and `live` gives an
iterator whose pulls the rig answers only when the design's loop takes them (a change, a drop, or
the end); changes made while none is pulled fold into one. The retry's wait is a fake timer the
rig moves only at the design's own step. After each step it compares the source calls the code made
(init, each visit's read and the version it reads, each subscription), the open connections, the
retries waiting, the catalog, every `content_live_source_failed` said (and nothing else), and how
each read of the collection settled. Its walks (about 0.5 s) run in the content package's `check`
on every pull request, which reads the formal area (its `turbo.json`); its forks and its walks told
apart (`formal-content-collection-forks.test.ts`, `formal-content-collection-apart.test.ts`, about
a second) run in the `formal-rig` job's first part.

The image build end's rig, ImageBuildEnd, runs in Node in the image package's own tests: the code it
walks is `BuildEnd` (`packages/image/src/vite/build-end.ts`), called the way the plugin's hooks call
it (`open` and `close` with each app build's own context, `leg()` and `start()` as the server leg
starts and again on each edit, `written()` as it is written). Each walk starts from a fresh
`BuildEnd`. The end it is handed is the rig's own, the stand-in for `write_built`: it waits on a gate
the rig opens with the design's outcome, then points its leg's pages at their files (or, failing
under watch, removes those that still hold the mark, as the plugin's `writeBundle` does), names a
file, and returns or throws. Kit is the rig's too, as main's Kit is: one output folder for the
builder, its prerender marking the pages unless the leg's last `start()` answered late, its adapter
publishing the folder, and nothing heard when another plugin's `writeBundle` fails. After each step
it compares what `open` and each settled hook answered, which leg's end runs and what it was handed
(late, and whether it got earlier names), the folder, what the adapter published, and every
`image_owed_end` said (and nothing else). Its walks (about 0.5 s) run in the image package's
`check` on every pull request, which reads the formal area (its `turbo.json`); its forks and its
walks told apart (`formal-image-build-end-forks.test.ts`, `formal-image-build-end-apart.test.ts`,
about a second) run in the `formal-rig` job's first part.

The cookie carry's rig, CookieCarry, runs in Node too, in core's `node` project: the code it walks
is `CookieCarry` (`packages/core/src/server/cookie-carry.ts`) on a request whose cookies are Kit's
own (`get_cookies`, from Kit's server runtime, so a path is resolved and serialized as Kit does it),
started as `ogygia.handle()` starts it. Each step is a call: a write is `cookies.set` (its path
`/`, `/p.html`, or `''`, with a domain or none) or an `event.fetch` to a sub-request whose answer sets the cookie, marked
with `CookieCarry.served` when the app gave it, and an answer is `CookieCarry.send`. Each write's
value is its place among the walk's writes, so each line an answer's `set-cookie` headers carry
names the write it came from; the rig compares those lines (name, domain, path, value) with the design's,
and whether a write was refused with `cookie_after_answer` with the design's `last`. The owner's
state is a vary owner of the walk's own, in a registry the request model installs: an answer leaves
through core's answer path (`answer`, as `owned()` calls it) and then the carry, and the rig
compares how many times core asked the owner to persist and the state lines the answer carried; a
change of its state after the answer is the owner's `app.lateState`, and the rig compares whether
core said `state_after_answer`. A walk ends only after an answer (`rests`), so what a write
recorded is always read. Its walks run in core's `check`, on every pull request. Its walks from
where each bug forks and its walks told apart (`formal-cookie-carry-forks.test.ts`,
`formal-cookie-carry-apart.test.ts`) walk in about a second, but drawing each planted bug's graph
took them past two minutes on a CI runner, so they run in the `formal-rig` job's fifth part.

The request model's rigs, Vary, Verdict and View, run in core's `node` project too. Vary's walks the real
owner registry (`packages/core/src/plugin/owners.ts`) and read set (`ReadSet.vary`,
`observe_reads`): the handle made with one flags owner or two of one prefix, requests, a render's
reads (a listed or unlisted cookie and header, the flag, a value no owner recomputes, the URL) and
a warm request; the flags owner is the rig's stand-in, so its carrier, inputs and request-guard
bugs (`whole_cookie_key`, `inputs_drift`, `same_flag_reads_request`) are unseen here. Verdict's walks core's answer path
(`answer`, `packages/core/src/server/request-model.ts`, and `VERDICT`): each answer the design sets
up is set up as the app, an owner and the page store would (the facts, the response) and the rig
compares the headers that left. View's walks origin's view (`watch_view`,
`packages/core/src/server/view.ts`, taken at the request scope's end through `answer`, a hole's in
the real hole endpoint) and the ingest of edge hits (`ViewIngest`): an owner of `f:` records what
each `viewed` is told, a request sends a forged `og-rid` or not, and the CDN delivers each
request's records as the log lines its CDN writes (with `og-rid`, Cloudflare's: one Workers Trace
Events line of the invocation's records, written by the edge half's `logRecord`, page first with
its `n`, and the `http_requests` line of the Worker's Cache API lookup; without, Akamai's
DataStream lines, the record in the custom field). The page store's own receiver
(`read_log_batch` and `hand_on` in `packages/postrender/src/views.ts`, which `store.views()` runs)
reads them with its target's `LogCaps` and hands them to the ingest. After each step the rig
compares the exposures, what the receiver counted lost and each `view_record_lost` said with the
design's. It found one bug: a delivery whose only record left was a hole that fell back, its page
record lost, was never handed to the ingest, so its loss was a silent zero (fixed: a batch that
lost a record is handed on even with no hit in it).
Their walks run in core's `check`; their forks and walks told apart (`formal-vary-forks.test.ts`,
`formal-vary-apart.test.ts`, `formal-verdict-forks.test.ts`, `formal-verdict-apart.test.ts`,
`formal-view-forks.test.ts`, `formal-view-apart.test.ts`) run in the `formal-rig` job's first
part.

The router's rig, Navigation, runs in the browser, in core's browser project: its walks in
Chromium alone (WebKit and Firefox refuse a page that writes history thousands of times in seconds),
and its walks told apart from each planted bug (one walk each) in all three engines. The code it
walks is a real `SpaRouter` (`router.ts`, and the navigation chunk `router-nav.ts`), one of each
walk's own, started as the runtime starts it on the walk's first page (its listeners are taken off
as the walk ends). The visitor's steps are real: a click on a link, a click a `beforeNavigate` guard
cancels, `history.back()` and `history.forward()`, heard through the browser's `popstate`. A click
is the anchor's own `click()`, on an anchor made for it: untrusted, so the router's join of a
re-dispatched click (`#joins`: untrusted, on an anchor it took a click from before) never applies,
and the visitor's path is the one walked (the re-dispatch has its own tests:
`router-same-document.test.ts`, `router-document-fetch.spec.ts`). The
network's and the browser's steps wait on gates the rig opens: each page fetch is held until the
design answers it (a page, or a file the browser keeps the page for), and each view transition's
update callback (the swap) until the design runs it, so a swap a newer click left behind runs when
the design says. A navigation handed off runs the real `hand_off` (the visit ended, the choice of
a new entry or the one it is on); the one stand-in is its last call, the browser's document load
(`load_document`): `location` cannot be replaced, so the rig counts the load with how it writes
history (`assign` or `replace`), and the browser keeps the page on screen, as it does for a
download. `hand_off`'s own refusal of a visit already left is run but never reached with one: every
step of the design that hands off checks its visit first (a claim's code still loading, where only
`hand_off` would, is not modelled). After each step it compares the page on screen, the address bar's page and
entry, the router's entry of the page on screen, the navigation machine's state and address, the
fetches out, the swaps the browser has yet to run, and the hand-offs; each entry's id is the code's,
read once as the entry is written and held to it from then on. A claim is compared as it is made:
the router's own `popstate` handler is wrapped, so the rig looks before the microtasks after it load
the claim on. Every wait is on a signal (a fetch asked for, a transition started, a hand-off, a
`popstate`); none times a download. Its walks and its walks told apart take about 3 s on every
pull request (`formal-navigation.test.ts`); its forks (about 3,000 walks) run in `formal-rig`, and
the code they drive (`router.ts`, `router-nav.ts`, `navigation.ts`, and what the router boots from:
`seeds.ts`, `session.ts`, `boot-link.ts`, `lazy-link.ts`) is that job's input.

The router's history rig, History, runs in the browser too, in Chromium alone for the same reason:
the code it walks is a real `SpaRouter`, one of each walk's own, started as the Navigation rig
starts it. Each page fetch is answered at once with a page that asks for no view transition, so a
navigation is walked whole and each step waits until the router is idle (and, for a Back or
Forward, until its `popstate` was heard), up to 5 s. The visitor's steps are real: a click on a
link, on a link to a fragment no element has and on one to a fragment an element has (left to the
browser, which writes the entry and fires `popstate`), `history.back()` and `history.forward()`; the
app's step is `history.replaceState` with a state of its own. After each step it compares the page
on screen, the address bar, the router's mark on the entry the browser is on (each design entry held
to the code's id from when it is met), the app's state there, whether the router's `current` is that
entry, and the pages fetched. Its walks at the rig's sizes (about 9,000 walks, 10 to 12 s), its
forks (about 6,800 walks) and its walks told apart all run in `formal-rig`, none in `check`
(`formal-history-forks.test.ts` holds the walks at the rig's sizes, in the job's last part). The
files its walks drive (`router.ts`, `router-nav.ts`, `navigation.ts`, `seeds.ts`, `session.ts`,
`boot-link.ts`, `lazy-link.ts`) are that job's input. It does not walk the router's place machine
(HistoryPlace's rig does, below), and the write `adopt` makes of the
entry's address is never seen
([#2880](https://github.com/ogygiajs/ogygia/issues/2880)).

The router's place rig, HistoryPlace, runs in the browser too, in Chromium alone: the code it walks
is a real `SpaRouter`, one of each walk's own, started as the History rig starts it, with a
`beforeNavigate` guard of the rig's that cancels every Back and Forward or lets each through, as the
design's guard does. The visitor's click is a click on a link to a new page; the app's steps are its
own `history.pushState` (with a state of its own, or with the entry's state copied into it, the
router's id with it) and `history.replaceState` (its state over the router's id). The browser's
line of steps is the rig's: a Back or Forward the visitor presses and each `navigation.traverseTo`
the router calls (held, never run at once, its mark with it) wait in it in the order they were
asked for, and each runs by the real `history.go` or `navigation.traverseTo` when the design's
browser takes it, so the `navigate` event and the popstate are the browser's own, with the
Navigation API's key of the entry it lands on; a Back or Forward the design says goes nowhere is
dropped unrun, and a step of the router's that goes nowhere runs, so the browser settles it.
Each page fetch is answered at once, and each step waits until the router is idle (and, for a step
the browser takes, until its `popstate` was heard), up to 5 s. After each step it compares the page
on screen, the address bar's page, the router's mark on the entry the browser is on and its
`current` (read only while that mark is there: elsewhere the read would take the entry over; the
address that read writes into the entry is put back, as on an entry whose state the app copied it
would move the page's entry to the copy's address, [#2887](https://github.com/ogygiajs/ogygia/issues/2887)), the
router's place (heard through `observe()`: its kind, its entries and its step), the line of steps,
how many times the guard was asked and the page was left (`leave`), and the pages fetched. Its walks
at the rig's sizes (about 10,500 walks, 8 s), its forks and its walks told apart run in `formal-rig`,
none in `check` (`formal-history-place-forks.test.ts` holds the walks at the rig's sizes, in the
job's last part). It was proved by breaking the real code by hand: `landed` with the own-entry
shortcut taken away (a Back onto the page's own entry, from one the app pushed, leaves the page) and
with the place left as it was on that entry (the router stays off the page it is on); each was
caught.

The soft refresh's rig, SoftRefresh, runs in the browser too, in Chromium alone: the code it walks is
a real `SpaRouter`, one of each walk's own, started as the Navigation rig starts it. The app's steps
are real: `invalidateAll()` on the router, and a click on a link to the other page. Each page fetch
is held until the design answers it, and each kind of answer is one of several, picked by the
walk's number: an ogygia page (its head carries a meta naming the refresh that fetched it); a page
a refresh cannot merge (a page that is not ogygia's, a Kit csr=true page, an ogygia page redirected
to another page); no page (a failed fetch, a non-2xx Kit page or page that is not ogygia's); and,
for the navigation, a page the router will not render (a page that is not ogygia's, a Kit csr=true
page, a failed fetch). An aborted fetch fails as the browser's does, and the navigation's fetch
that a refresh's cache bump aborts and asks again is held as the navigation's. A navigation's page
the router renders is built and held at its task yield (the boot link's `yield_task`, its last
wait before the commit) until the design's commit step, so refreshes start, merge and reload
between its answer and its commit. The router's `reload` and `load_document` (its hand-off to the
browser) are the stand-ins: the rig counts each, and the page stays. After each step it compares
the page on screen, what the head says it is of, the navigation machine's state, the soft refresh
machine's, the fetches out, the reloads asked, the pages handed to the browser, the
`soft_refresh_failed` words, and which callers' promises settled (a refresh that ended settles a
few microtasks later in the code, so its promise is held to the design at the design's step that
settles it). A walk's end fails out loud when a refresh's promise or the navigation never settles.
Its walks at the rig's sizes (1016 walks, 6 s), its forks (1258 walks, 6 s) and its
walks told apart run in `formal-rig`, none in `check` (`formal-soft-refresh-forks.test.ts` holds
the walks at the rig's sizes, in the job's last part); `soft-refresh.ts` joins the router's rig
code as that job's input. It was proved by breaking the real code by hand: a navigation's commit
that leaves the refresh's machine as it was (a refresh still out once the next page went in) was
caught at the navigation's step; a refresh that merges a page redirected to another page, and one
that reloads for a non-2xx Kit answer, were each caught at the refresh's answer.

The form continuity rig, FormContinuity, runs in the browser too, in Chromium alone: the code it
walks is the real `snapshot_forms` and `arm_form_restore`, called by a real `SpaRouter`'s commit,
one of each walk's own, started as the soft refresh's rig starts it, under a path of the walk's own
(the store of saved fields is the module's, so an earlier walk's are never this walk's). Both pages
of a walk have that one path and differ by their query (`?p=p1`), so a field kept under the path
alone lands on the other page. Each page is one island with one text field. The visitor's steps are real: a value typed into the field, the
field cleared, a click on a link. Each page fetch is held until the design lands it, then answered
with the page it lands on (redirected when that is not the page asked), its island hydrated already
or still waking. The boot link's morph is off, so the swap brings each page's own markup. An island
wakes as the runtime wakes one: marked hydrated, it says `ogygia:hydrated`. The restore window's
timer (a timer of `RESTORE_WINDOW_MS`, now exported for the rig, set while `arm_form_restore`
runs) is held and fired at the design's step that closes the window; every other timer is the
browser's. After each step it compares the page on screen and the address, the field's value,
whether the island is hydrated, the navigation machine's state, the page fetches out, the restore
window's timers pending and the `ogygia:hydrated` listeners `arm_form_restore` added that are still
on the document (a timer that fires and leaves the window listening differs). Its walks
at the rig's sizes (2208 walks, 8 s), its forks (2864 walks, 11 s) and its walks told apart run in `formal-rig`, none in
`check` (`formal-form-continuity-forks.test.ts` holds the walks at the rig's sizes, in the job's
last part); `form-continuity.ts` joins the router's rig code as that job's input. It was proved by
breaking the real code by hand: no restore of an island hydrated as the page goes in, no
`ogygia:hydrated` listener, a page left with its field as the server sent it that keeps what was
saved, a window the next page leaves open when it has no fields saved, and the router arming the
restore under the address asked rather than the page it landed on, `document_key` reading
`url.pathname` alone, the router keying the store by path alone, a hydrated listener added by hand
that the window's close leaves in place, and #2898 put back (its walk then gives the saved field
over what was typed, where the design gives nothing); each was caught.

The page sheets rig, PageSheets, runs in the browser too, in Chromium alone: the code it walks is
the real navigation's build and commit (`restorer_in` and `merge_head`, `router-nav.ts`), run by a
real `SpaRouter` of each walk's own, and the real restorer (`restore` and `restore_adopt`,
`packages/rewrite/src/restore.ts`), as the page's `__og_restore` and `__og_restore_adopt`. Each walk
keys its page sheets by the walk, so nothing an earlier walk left in the head, or the restorer kept,
is this walk's. Each page lists one page sheet, in its head or (on odd walks) inline in its body,
and one element whose shadow root names it; the first page is restored by the real restorer. The
visitor's click on a link is real, and the app's `goto` to the page on screen calls the navigation
off. A deferred region's sheet is lifted by the real restorer from answer markup put in the page.
Each page fetch is held until the design answers it; the page's restorer is in, or loading
(`__og_restore_ready`) until the design lands it or fails it (a load that settles with no
restorer, or, on odd walks, rejects); the restorer wait's timer (a timer of `RESTORER_WAIT_MS`, now
exported for the rig) is held and fired at the design's step; the build is held at its task yield
until the design's commit. The browser's load of a page given to it is counted, and the page stays.
After each step it compares the page on screen and the address, the navigation machine's state, the
page fetches out, the restorer waits' timers pending, the builds held, the pages given to the
browser, each page sheet's copies in the head and how many of them the page owns, and whether the
element on screen has its sheet. Its walks at the rig's sizes (306 walks, under a second), its forks
(252 walks, under a second) and its walks told apart run in `formal-rig`, none in `check`
(`formal-page-sheets-forks.test.ts` holds the walks at the rig's sizes, in the job's last part).
The rig takes the wait's length from the code (`RESTORER_WAIT_MS`), so the 3 s the promise names is
held by its own test, `router-restorer-wait.node.test.ts`; rewrite's `restore.ts` joins the router's
rig code as that job's input. It was proved by breaking the real code by hand: the restorer's head
step moving an incoming page's sheets into the head on screen, the commit's merge ignoring a copy a
deferred region lifted, `sheet_for` reading only the head on screen, the restorer wait with no
timer, and a failed restorer load counted as in; each was caught.

The devtools dock's rig, DevtoolsDock, runs in the browser too, in core's browser project (core's
tests read devtools' source): the code it walks is the real launcher (devtools `ui.ts`), the real
dock (`Devtools.svelte`, mounted by the real `mount_app`) and its real Page tab (`PageTab.svelte`,
reading the page through the real `read_page`, a real page beacon and the real hook record). Each
walk loads a launcher of its own (`ui.ts` under a query of the walk's, so its one dock is the walk's),
installed as the dev server's boot installs it, with no layout saved and the beacon started again.
The visitor's steps are real: a click on the launcher (the plain button before the dock's code is
in, the dock's own after) and a press on a tab. The world's steps are the rig's: the dev server's own
load waits on its timer and the browser's idle callback (a second timer where WebKit has none), each
held until the design's idle step; the dock's code download is held (a stand-in for `import_again`,
the one module the rig mocks) until the design lands it or fails it; the dock's 0.7 s refresh is held
and fired at the design's refresh; a finding comes as a warning the rig hands to the real beacon
(`beacon_warning`, a code of its own: no real Svelte warning is raised), and the router's swap as the `navigated` hook the dock's record keeps (a tick of the clock
after the last finding, so the swap cuts it off as a real one does). After each step it compares the
launcher (its button and label, the download out, the dock mounted), the dev server's load still to
come, whether the window is open, the refreshes running, the tab pressed, and, while the Page tab is
on screen, the page its note names and how many of the page's findings since its swap it lists; a
failed download must say `devtools_dock_load_failed` once and the button must come back (the fresh
URL of the next ask is `import_again`'s, which the rig mocks). Its walks at the rig's sizes (244 walks,
3 to 4 s), its forks (560 walks, about 7 s) and its walks told apart run in `formal-rig`, none in
`check` (`formal-devtools-dock-forks.test.ts` holds the walks at the rig's sizes, in the job's last
part); they pass in all three engines. The dock's code (`ui.ts`, `ui-app.ts`, `Devtools.svelte`,
`PageTab.svelte`, `page.ts`, the hook record and the beacon) is that job's input. It was proved by
breaking the real code by hand: the Page tab's read not keyed on the refresh, a close that leaves the
refresh running, and a dock that opens only for a press its code lands under; each was caught.

The scroll hold's rig, ScrollHold, runs in all three engines, in core's browser project: the code it
walks is the real `hold_scroll` (`router-nav.ts`) on a page the rig builds, islands above the saved
place that wake on load, then a block whose height the rig sets so the page scrolls short of the
saved place or past it. The browser's clock and frames are the rig's: `setTimeout`, `clearTimeout`,
`clearInterval`, `requestAnimationFrame` and `ResizeObserver` are faked for the walk, and each design
step runs the callback the code left (a frame, a timer, a size change). The visitor's input is a
`pointerdown` on `window` (the listeners of the other kinds are counted, not each fired), an
island's wake is its `ogygia:hydrated`, the app's scroll is a `scrollTo`, and each scroll event is
sent by hand when the design hears it (the browser's own are stopped, so the order is the
design's). After each step it compares where the page is, the anchoring, the timers set, the
frames asked for, whether the observer watches, and the listeners the hold keeps. Its walks take
under a second; its forks and walks told apart run in `formal-rig`.

The hole's rig, RegionHole, runs in all three engines, in core's browser project: the code it walks
is the real region element (`core.ts`: its `hole` and `hole-answer` machines, its binding to an
address, its fetch and its failures) over the real frame store. Each walk has a store and a hole of
its own, `when="interaction"` so its schedule fires only at the design's step (a `pointerdown` in
it), in a static held region whose tick re-mints it as a refresh does (the live program moves its
`endpoint` and renews it). The app's steps are real: the hole put in the region and taken out, the
press, the tick, an answer written at its address (`write`, as a twin, a batch or a command
writes). Every request is held until the design lands it (an answer, a 204, a 500, or a whole
document, which the hole refuses), and one called off rejects as the browser rejects it. The
page's retries are the rig's (`runtime_session.visit.retries`, PageRetry's to design): a hole that
waits for the page's try waits until the design tries or gives it up. After each step it compares
whether the hole is in the page, its hole machine (and its tries while armed, fetching or
retrying), its hole-answer machine, what it shows (its fallback or an address's answer), the
addresses asked for in order, the requests still out (only the hole's own), whether it waits for
the page's try, and how many times `holeFailed` told its failure, against each time the design's
`told` turns true. A page whose try never comes (`retry_timer_lost`) is not one it sees: it gives
the page's try by hand. Its sizes are the code's tries (`region_fetch`'s three) and a fetch for
each, so a hole's last try with nothing for its address up fails it, told, against the code:
there a failure and a refusal reach the same state, and the rig lands a failure (so too where
either rests under an answer for its address). Its `today` is empty: a hole that had an answer,
whose fetch failed, asks again at once when the page's try comes, and the old code's hole that
stayed retrying there (`put_back_retry_lost`, #3066, fixed by #3072) is told apart. Its walks take
half a minute to two minutes an engine; its forks and walks told apart run in `formal-rig`.

The live region's rig, LiveTick, runs in core's browser project: the code it walks is the real
region element's live program (`applyLive`, `#live_put_back` and `#teardown` in `core.ts`;
`live-program.ts`: its live machine, its subscription at its address, its painted order) over the
real frame store. Each walk has a store and a live region of its own, on the page from the start.
The app's steps are real: a value handed to the region as transport hands one (written to the
store at its address with its data version, then `applyLive` with that order), a value with no
address, an interactive value whose island is the rig's probe (its entry, `/@formal-rig/<gate>.js`,
one per walk, waits on a gate the rig opens where the design's code lands), an answer written at an
address (`write`, as a command's region does), and the region taken off the page and put back.
After each step it compares whether the region is on the page, its live machine, what it shows (a
write's answer, by the design's stamp; the island's markup; or nothing), the store's watchers at
each address (the region's subscriptions: it is the only one), whether the island is mounted (the
probe's mounts less its unmounts), and whether its code was asked for. Its `today` is empty: a
static value at another address listens only at the new one (#3074), so the old code's first
subscription kept (`live_url_kept`, #3067), one painted order for every address (`order_shared`,
#3067) and an old subscription kept past its visit (`old_listener_kept`) are each told apart. A
region put back applies its last value again. Its rig stays at two stamps (3160 walks), where
every planted bug it must tell shows. Its walks take minutes a run (93 s in chromium, 98 s in
webkit and 159 s in firefox on a busy runner); its forks and walks told apart run in `formal-rig`.

The federation's rig, SignedHop, runs in Node, in the federation's own tests: the code it walks is
`sign_headers`, `verify_signed_request` and its replay memory (`wire.ts`), and `peer_fetch`
(`hop.ts`). The receiver's clock is the fake `Date`, a millisecond a tick, and its `skewMs` is the
design's `Skew`. A sign is `sign_headers` with the clock set to the call's signing time, by the
listed key for the receiver's audience; a delivery is `verify_signed_request` on the call's headers,
all of them, only the token or only the older headers: as signed, its first signature changed, or
a signed field changed with every signature kept, once for each field (the claims in `x-og-user`,
the path, the method), so a field left out of either form's signed data is accepted where the
design refuses. A foreign delivery is a call signed on the spot by a key the receiver does not
list, or by the listed key for another app. The rig compares whether the code accepted each, and
whether it said `federation_replay_full`, with the design's `last`, and that a call the code takes
into its memory is kept until the tick the design's new entry ends. A request is `peer_fetch` to a
real local server that answers a document, or each redirect in turn (301, 302, 303, 307 and 308 to
a second server, and a 302 with no `location`); the rig compares whether each threw `Redirected`,
and whether the second server heard a signed request. Its claims are `hop_claims` (`carry.ts`) for
a shell request of the design's visitor that read the design's `before` first: the rig compares the
varies they carry and their values with the design's, and the shell's read set once they are built
with its `after`. Every answer closes its connection, and a
request on a socket kept from an earlier one fails the walk: a walk that held the event loop past
the server's keep-alive time once met a socket the server was dropping (`ECONNRESET`). The replay
memory is the real `nonces()`, one per walk at the `Max` its plan was drawn at (each plan carries
its sizes; `@ogygia/machine`'s `nonces` hands each take to the walk's own; the code's holds
100,000), and a good call taken before each walk ends the warning's streak, as the design's `told`
starts. The rig's own walks reach tick 2, where a call signed at 0 is one tick past the window. The
heap's order is walked at a memory of 2 (`pops_latest`, two calls that end at different ticks) and
a call signed ahead at 3 ticks (`until_from_clock`). A walk ends only after two deliveries
(`rests`), so a memory that forgot a call is seen when the call comes again. Its walks, its forks
and its walks told apart are about 31,000 steps, 5 s in all, so the one test file runs them in the
federation's `check` on every pull request, and that `check` reads the formal area
(`packages/federation/turbo.json`).

The federation's second rig, PeerMount, runs in Node, in the federation's own tests: the code it
walks is a real peer handle (`federate()`'s, a new one each walk), its document cache (the app's
vary store, one per process, so each walk starts by evicting every document of the peer), the real
`mount()` routes over it (a plain mount and a streamed one, in a real `routes()` table) and the real
thaw handle (`serve_federation` on a notice signed by the peer's key). The peer is one or two local
servers, its origins, and each page call or POST is held at the origin it reached until the design
answers it: an answer's headers first (200, its body kept open), then a document of the version the
step names (the page, its error page, a redirect) ended into that body, a body cut partway (its
socket destroyed), a 503, a 500, or no answer: its socket destroyed before headers, or the origin
silent until the hop's timeout fires. That timer is the rig's own: each timer of the peer's
`timeout` is held unstarted, paired with the call it bounds (the rig's `fetch` names it in a
header), and fired by the design's step, so no walk waits on the clock and a timeout is seen to be
no visitor leaving. Every hop response the code was handed is kept, so the rig sees whether its
body is being read and how many answers were neither read nor let go (`loose`). Every answer closes
its connection. A read is a request through the table inside the rig's own request context
(`set_current_request` over an `AsyncLocalStorage`), so its end cancels the read as the handle's
does. Time is the fake `Date`, the store's clock, a copy's ttl a step of it. After each step the
rig waits for the code to settle, each wait on a signal (a call arriving, a connection closing, a
response or a chunk of it, up to a cap of turns, then a few turns more), and compares the calls the
servers hold (none, or one at the design's origin, the same call or a new one as the step says, and
whether its body is being read), how many answers were neither read nor let go (the design's
`loose`), the copy kept (read from the store's own memory backend, which the rig wraps only to
learn the keys the store put: there or not, its version, a good page or not, past its ttl or not as
the store reads it), each read (waiting, a streamed one showing its placeholder; or answered with
the status, the view and the version the step shows), the POST out and the origin it went to, and
each `federation_peer_*` warning. Its walks (about 115,000 steps, 6.5 minutes) and its walks told
apart (2 minutes) run in the federation's `check` on every pull request; its walks from where each
bug forks (about 800,000 steps) are `formal-peer-mount-forks.test.ts`, run in `formal-rig` and left
out of every other run, in all six of its parts, each every sixth walk: one planted bug's forks
(`post_fails_over`'s, at two origins and a POST) are most of the steps, so a share of the bugs
would leave one part with nearly all of them, and the code they drive (`peer.ts`, `hop.ts`,
`mount.ts`, `serve.ts`) is that job's input.

The federation's thaw rigs, ThawNotices and DeployThaw, run in Node, in the federation's own tests.
The ThawNotices rig walks the real `broadcast_thaw` over the real outbox of publish notices
(`post_thaw`, `peer_fetch`, the peer policy of 4 tries), from a real federation with two peers.
Each try is a `fetch` the rig holds until the design's step answers it. Peer `p1` is a real
receiver: a second real federation, whose thaw handle (`serve_federation` on the signed POST the
producer sent) answers each try, its store the rig's `invalidate` hook, which applies the notice or
throws as the step says. Peer `p2` is the rig's own receiver, which keeps the ids it applied. A try
refused is the receiver's 503, a try never answered is its 5 s timer fired, and a lost answer is the
receiver's answer dropped and the `fetch` rejected. What `p1` passes on to its own peers is answered
at once and is not the design's. The realm's timers and clock are the rig's (`Timers`, in
`formal-rig.ts`), and its random is 0, so each wait between tries must be one timer of the policy's
wait after that try. The clock keeps each peer's own time, as each send runs on its own and the
policy's deadline counts from its start: a try never answered moves its peer's time on by the try's
5 s before its timer fires, and a wait ends when it is due. After each step it compares each peer's
tries and whether one is out, the notice's id on each, what each receiver applied, each `federation_thaw_notice_failed` by the peer it
names, the timers pending (each send's deadline, and its wait), and the peers the broadcast's answer
names. The DeployThaw rig walks the real `deploy_thaw_check` and its `deploy thaw` machine: an app
that exposes a table or one that exposes nothing, a request a call of `deploy_thaw_check`, the store
postrender's own `lastBuild` (its deploy check) over a memory backend holding one page of the
build before, whose build marker holds the build before, this build, or none: each call is held until the step runs postrender's check, with
the store answering, every store call failing, every call after the marker's read failing (its
evict or its write), or the marker's write landing and then throwing (its answer lost); a newer
build deploying is the rig writing that build in the marker, as its instance would, and the store
losing its record is the rig evicting the marker; and each peer's send the outbox's `put`, held until the step ends it taken or given up (the
outbox's own tries are ThawNotices'). The wait after a try passes by moving the rig's clock to 30 s
after the check that left the thaw to be tried again ended. After each step it compares the
machine's state and the thaw it owes (heard through `observe()`), the store's calls, the build its
marker holds, the snapshot of the build before (none, holding its page, or empty), whether that
page is evicted at origin, whether its purge after the deploy drain is queued, each peer's sends,
the notice ids sent, the first request's promise, and each
`federation_deploy_thaw_undelivered` with the peers it names; then it makes a request the design
does not count, which must join the check running, or start nothing once done or a millisecond
before the wait passed. Where the design takes a step of the code's own that no input starts (an app
that exposes nothing ends its check, a round whose sends all ended ends), the code takes it in the
same run of microtasks, so the rig compares after it. Both rigs' walks take under a second, in the
federation's `check`; their forks and walks told apart (`formal-thaw-notices-forks.test.ts`,
`formal-thaw-notices-apart.test.ts`, `formal-deploy-thaw-forks.test.ts`,
`formal-deploy-thaw-apart.test.ts`, a few seconds in all) run in `formal-rig` and are left out of
every other run, and the code they drive (`federate.ts`, `hop.ts`, `serve.ts`, and postrender's
`deploy.ts` and `postrender.ts`) is that job's input. DeployThaw's walks end only once the check is
done, so a check tried again after a store that failed is walked to its answer.

The federation's probe and endpoint rigs, PeerProbe and PeerEndpoint, run in Node, in the
federation's own tests. The PeerProbe rig calls the real `probe_peer` (behind `probePeer`) with a
timeout and a signal of the rig's. Each GET is a `fetch` the rig holds until the design's step
answers it (401, 200, 404, a 302 with a location, 500), drops it (`TypeError`), or leaves it out;
a catalog answered 200 has a body the rig holds until the step gives it (a catalog, JSON that is not
one, not JSON) or errors it partway, and every other answer's body is a catalog, so code that reads
a catalog behind a non-200 is seen. An abort of a GET's signal rejects it and errors a body not read
whole, as a platform `fetch` does. Timers are the rig's (`Timers`): the time running out is the
probe's own timer fired, which must wait the timeout given. After each step it compares each GET's
sends and whether one is out, whether the catalog's body is being read, the timers pending, the
listeners on the caller's signal, and what the probe settled with (its `pages` and whether a catalog
is listed, the signal's own reason, or another error). The PeerEndpoint rig drives the real hole of
a shell federation whose peer has two origins: the hole is minted by the shell's own signer, and
the browser's ask is a call of `serve_federation` with a request whose signal the rig holds (the
visitor leaving is that signal aborting). Each ask of the peer is a `fetch` held until the step
answers it (200 with a body held as the probe's is, 204, a 403 with `x-ogygia-deny: expired`, 404,
a redirect, 500), or its own timer, which must be the peer's 5 s, fires. Every answer but a 204
carries a body, so one neither read nor let go is seen (`bodyUsed`). After each step it compares
each origin's asks (a second one carrying `renew=1`), whether an ask is out or a body is read, how
many answers were neither read nor let go, the hole's answer (200 with the region's HTML, 204, 502,
or a throw), and that nothing was said. Both rigs' walks take well under a second, in the
federation's `check`; their forks and walks told apart (`formal-peer-probe-forks.test.ts`,
`formal-peer-probe-apart.test.ts`, `formal-peer-endpoint-forks.test.ts`,
`formal-peer-endpoint-apart.test.ts`, a few seconds in all) run in `formal-rig`, and `peer-probe.ts`
joins that job's input. Each rig was proved by breaking the real code by hand: the probe's scope
left open, a redirect read as none, no timer, a timer of another length, a timer that aborts
nothing, the catalog read on any status, the caller's abort read as none, 401 read as open, and the
listener left on the signal; the endpoint's renewal dropped, made twice or without `renew=1`, a 500
that stops, a 204 that fails, a 404 or a redirect that moves on, an ask that outlives the request or
waits another length, a visitor who left whose hole asks on, and a 500 for the hole's 502. Each was
caught.

The machine's rigs, Queue, Outbox and Mailbox, run in Node, in `@ogygia/machine`'s own tests
(`*.node.test.ts`, so the browser runs leave them out), and that `check` reads the formal area
(`packages/machine/turbo.json`). Each walk drives a new primitive: a `queue()` with a `max` (the
plain line; QueueRules walks the lines with more rules), an `outbox()` with an `id` and a policy of the design's tries (no wait between
them, a deadline), in order or not as the walk's first state says, and a `mailbox()`. What the
app does is the rig's own code: a job's `start` throws, or records its place, as the design's job
does; a send's tries are held until the design answers each (applied, applied with its reply lost,
or not applied), and the receiver is the rig's, which drops a second copy of an id (so
`no_dedupe` is in the rig's `unseen`: only the rig's own receiver could break it); a handler
throws as it starts, or takes its turn and waits on a plain `await` (which keeps the turn) for the
design's next step of it: post, `turn.wait(work)` or end (MailboxWaits' handler may also fail,
and never awaits its waits: it calls `turn.wait` and hears each on its own, so its code goes on as
the design's does; its second wait is the rig's call on the same turn, from outside it; a
rejection left unhandled is counted by the handler that rejected). Timers are the rig's (`Timers`, in
`formal-rig.ts`): each one the code sets is kept with its delay and the time it is due on the
rig's clock, and fires only on the design's step (the queue's deadline timer on `TimerRuns`, and
only the timers due by then; a send's deadline, the pending timer of the policy's deadline length
set as its first try went out, on `DeadlineComes`), so no walk waits on the clock. As a queue job's
deadline comes a timer must be due by then, and after each step the pending timers are counted
against the design: one while a timed job waits and none otherwise for the queue, one per send
out for the outbox. So a queue that arms its timer for the latest deadline, or leaves an old timer
behind, and a policy deadline of the wrong length are seen. The queue's deadlines are read ahead from
the walk: the jobs whose deadline comes in it get deadlines in that order, so the rig's clock set
to one makes it and those before it due, and no other. A handler's work is settled on the design's
step that takes it back: the code settles work and takes the handler back in one run of
microtasks, so the design's `settled` is the code's wait still out: the design's step from
`waiting` to `settled` does nothing in the code (see "What the models do not say yet"). After each step the code's
microtasks run out (two turns of the event loop), and the rig compares each job, item or handler
as the app's code heard it, the places held and the jobs waiting, each put's answer, each ask's
answer and the late wait's, the order jobs, sends and handlers started, and each message the code
said (`machine_queue_start_failed` and `machine_mailbox_handler_failed` by the job or handler
that threw; any other is a difference). Their walks, forks and walks told apart are about
310,000 steps and take about 180 s in all (most of it drawing the graphs at three jobs, items or
handlers, where `lifo`, `throw_stops_line`, `release_twice`, `out_of_order`, `throw_ends_drain`,
`resume_cuts_line` and `late_wait_ends_turn` are walked). MailboxWaits adds about 610,000 steps
to the main walks (every pair of its steps) and about 600,000 to its forks and walks told apart,
about 100 s more in all, most of it drawing its graphs and walking its pairs (two handlers, each
with two waits that may be out at once).

The OutboxRetries rig drives a real `outbox()` with an `id`, a `waitUntil` and a policy of the
design's tries with a wait of 1 s between them (no jitter, a deadline), in order or not as the
walk's first state says, through what Outbox's leaves out: the wait after a failed try, the
deadline coming during it, a put of an id waiting to be tried again, and a later put of an id
whose send ended (at 2 sends of an id only on `done_kept`'s and `give_up_put_joins`' walks,
`bug_sizes`; at 2 the main walks
take about 20 s). A try is held until the design applies it or fails it. A wait is the
pending timer of the policy's wait length set as its try failed, and fires on the design's
`WaitEnds`; a deadline is Outbox's. After each step it compares, beside what the Outbox rig
compares of the send now, that each put of an earlier send has its answer, whether the work each
put handed `waitUntil` is still held (all of the send now while it is out, none once it ended),
and the pending timers: one deadline per send trying or waiting, and one wait per send waiting.
A send given up is two steps of the design (`giveUp` hears it, then its id is let go) and one of
the code's: the puts and joins the design makes between them the rig makes from inside its own
`giveUp`, and it compares once the id is let go. At 1 send of an id those are puts and joins of
the other item; a put of the id being given up is walked only at 2 sends of an id: from `done_kept`'s
forks, and on `give_up_put_joins`' own walks told apart. Every planted bug is told apart; its walks, forks and walks told apart
take a few seconds.

The QueueRules rig drives a `passQueue()` with the rules the page's downloads use (`priority`,
`ready`, windows, and a budget of `ms: 0` with `defer`), in a smaller shape: a `max` of 2 (the
downloads set none), one window (the downloads use two, and a job may be in both), and a `ready`
whose rule job throws once. Its yield is the rig's: it keeps each resume, the design's resume
step calls the oldest, and on the design's step where a yield throws the first yield of that step
throws. A job's `start` is one call of the code's: as the code calls it, the rig takes the design's
steps inside that start (a push, a cancel, its own place released) and its end (a return or a
throw) inside the call, comparing after each. A resume the code runs at once, after a yield that
threw, is the design's next step. Beside what the Queue rig compares, it compares the resumes still
to come, each `machine_queue_yield_failed`, and that a rule's throw reaches the rig exactly on the
design's step where the rule throws. Its walks end only once every job is pushed, so a drain left
running by a rule that threw (`rule_throw_stalls`) is seen at the next push. Its walks, forks and
walks told apart take about 40 s of test time in all, most of it drawing its planted bugs' graphs.

The machine's rigs of Scope and Flights run the same way, beside them. The Scope rig drives four
real scopes (`top`, its `child()`ren `mid` and `side`, side the newer, and `mid`'s child `leaf`)
through `defer`, `close` and `signal` (no listener, timer, observer, `adopt` or `task`: listeners,
timers and tasks are the ScopeHolds rig's, below). A cleanup
is the rig's own code: it does, when the code calls it, what the design's step that runs it does
(nothing, close the scope the step names, open, closed or still closing, and throw on what that
close threw, give a scope a cleanup, or throw), and each scope's signal has a
listener that only says it aborted. A close runs to its end inside the app's one call, so the rig
reads ahead from the walk: the cleanups the code runs and the signals it aborts in that call must
be, in order, the ones the design's steps up to the next rest run and abort. After the call it
compares each scope's `closed` and `signal.aborted`, and what the app's close threw (each cleanup's
throw, out of the AggregateErrors around it, once). `close_reruns` (its graph has no end) and
`return_bottom_only` (no walk from where it forks reaches a rest) are in its `unseen`. The ScopeHolds
rig drives one real scope through what Scope's leaves out: hold 1 is a capture listener on a real
`EventTarget` (given as `{ capture: true }`), hold 2 a listener on a Node-style emitter, hold 3 a
`timeout` on the rig's `Timers`; each returns its early release, which the app, the listener on the
signal and the cleanup may call. A hold the design gives with a release that throws is set on a
target whose removal (or the timer's clear) lets go of it and then throws. A task's work waits on a
promise the rig settles on the design's landing, or closes its scope before it returns. As Scope's,
it reads ahead from the walk: the signal aborting, each removal and the cleanup running, in order,
must be what the design's steps up to the next rest do. After each call the code's microtasks run
out, and it compares `closed` and `signal.aborted`; for each hold whether it is still held (an event
dispatched to the target is heard, the emitter has it, the timer is set) and how many removals the
code made; each task's outcome and whether its work ran; the cleanup; and what each close threw.
`release_spins` (no walk from where it forks reaches a rest) is in its `unseen`. The Flights
rig drives a real `flights()` of one key, with `keep` made from the answer and a `retry` policy of
the design's tries (the standard waits, no jitter, a deadline of 10 s; at the design's 2 tries only
the first wait, 200 ms, is walked), through
`get` (each with a signal of its own or none, `fresh` and a `priority` as the design's step says),
`peek`, `drop` and a caller's signal aborting; a kept answer's time runs out by the rig's `clock.mono`
moving past it. The realm's timers are the rig's (`Timers`): a failed try with tries left must set
one timer, of the policy's wait after that try and due that long from the rig's clock, and the
design's wait ending fires it. The deadline's timer is the one set as a flight starts; the
design's deadline passing fires it (in the wait, or with the last try out), or, with a try out that
has tries left, fails that try with the rig's clock where its wait would end at the deadline.
Each try listens with `onRaise` and counts the raises it hears. A drop with no
flight out and a kept answer's time running out are one step of the design (each lets the kept
answer go and changes nothing else); the rig takes it as the time running out. Each call of `run`
is a try, held until the design's step settles it; a flight is told apart by the `InFlight` its
tries are handed. After each step it compares each caller (idle, waiting, or the answer or failure
of which flight, or STALE), what `peek()` shows, the flights started, each flight's tries, whether
the signal of each flight's last try aborted (a flight out of time too), the flight out's priority,
how many raises each of its tries heard, and how many timers are pending (one per wait between tries
not yet ended or cancelled, and the flight out's deadline). It walks no keys, `max`, `weigh`,
`world` or jitter. `wait_raise_heard` (#2933: a raise in the wait between tries called the listener
of the try that already failed) is fixed: main is clean. `shared_never_lands` is in its `unseen` (it only takes a step away). Their
walks, forks and walks told apart take about 40 s in all. Its main walks are at one caller, so every
pull request's `check` walks it in about a second; the planted bugs a second caller shows (a
join, a fresh get while a flight is out, a caller left behind) are walked at two (`bug_sizes`).

The machine's rig of FlightsRoom and FlightsWorld (`formal-flights-keys-rig.ts`) runs the same way,
beside them. Flights is one key; what keys share is two designs beside it, as the state space
forces: FlightsRoom (three keys, `max` and `weigh`, a keep, the app's revalidations) is 2596
states, FlightsWorld (two keys, a keyed world and `touches`, two callers) 24356, and the world's
moves at three keys made the room hundreds of thousands. The rig drives a real `flights()` over
number keys, with `weigh` (FlightsRoom) or a real keyed `world()` and `touches` (FlightsWorld):
`get(key, { fresh })` with no signal, a revalidation (`void get(key, { fresh: true })`), a kept
answer's time running out by the rig's clock, and the world's `bump([key])` and `bump()`. Its work
is the rig's: each run is held until the design lands it, with an answer that carries its key, its
weight, the world key it touches or none, and whether `keep` keeps it. After each step it compares
each caller (idle, waiting, the answer of which key, or STALE) and what `peek` shows of each key
(nothing, a flight, or a kept answer with its weight or the key it touches, and whether a flight is
out beside it). Its main walks are at 2 keys of the room and 1 of the world, one caller, so every
pull request's `check` walks both in about a second; `use_not_counted` is walked at 3 keys
(`bug_sizes`). Its `unseen` holds `beside_never_lands` and `moved_never_lands` (each only takes a
step away: the rig walks every step of the design, so code that never lands them differs on its own
walks, where they land). Its walks, forks and walks told apart take about 7 s
in all.

The machine's rigs of Stage and World run the same way, beside them. The Stage rig drives a real
`stage()` on a real `scope()`: its build is the rig's (it keeps its `Staging`, listens to its
signal, and lands with a value, gives `STALE` or throws on the design's step), and so are the app's
commit, each discard and undo step (called, it must be the step the design calls next, and it
returns or throws as the design's does) and the signal's listener. Inside the app's commit and the
listener the rig takes the app's steps the design takes there (a `commit()`, a step given, the owner
closed). A call into the code runs to its end, so the rig reads ahead from the walk: the design's
own steps in that call (the close's cleanup, a run going on) are passed over as the code reaches the
next call into the rig's code. After each act, once the microtasks ran out, it compares the owner's
`closed`, the signal's `aborted`, what `ready` settled with, what each `commit()` answered, and how
many times `machine_stage_step_failed` was said. `close_hangs` is in its `unseen` (from where it
forks no walk reaches a rest). `stale_keeps_building` (#2844, fixed by #2847) is told apart
like the others: a build that gives `STALE` discards the real stage, as the design does. The World rig drives a real `world.keyed()`: the code remembers `KEYS_KEPT` (4096) keys and the
design 2, so each key of the design is 2048 real keys, always bumped and asked about together, and
the code folds whole groups where the design folds a key. After each bump it compares `stamp()`, and
`fresh(s, keys)` and `fresh(s)` for every stamp up to one past the newest and every set of keys,
with the design's answers; a bump of no keys changes nothing, so the graph leaves it out, and the
rig takes one after every step and compares again. Its main walks are at 3 keys, where one bump
folds at most one key; `fold_first_floor` is walked at 4 (`bug_sizes`), where one bump folds two.
Their walks, forks and walks told apart take about 30 s in all, most of it the World walks at 4
keys.

The machine's rigs of Cache, CacheNotices, Registry, KeyedRegistry and Policy run the same way,
beside them. The cache is two designs, so each stays small enough to walk: Cache is what a cache
holds and lets go, and why (each value weighs 1; the values of a key in `Pinned` are pinned; a
value's age runs out on the rig's clock and the age timer is the rig's `Timers`, fired on the
design's step), and CacheNotices is the notices as app code (`onEvict` is the rig's: inside it the
rig takes the app's steps the design takes there, a set, the same value set again, a delete, a
clear or the owner's close, then returns or throws, read ahead from the walk as the Stage rig
does). A value's `keep` is read ahead from the walk: the step that puts it past its age is at the
time of the rig's clock its set gives it. Beside Cache's cache an `lru()` takes the same calls for
as long as nothing past its age, no stamp and no pin changes what goes or refuses a set, and what
it holds is compared too, and so is a second cache with no `onEvict` that takes the same calls. After each
step the Cache rig compares the notices the step gave, what `set` answered and `get` gave,
`entries()`, `size`, and `peek` and `has` of every key; the CacheNotices rig compares every notice
heard, `entries()`, `size`, `has` of every key and how many times `machine_evict_failed` was said,
and as each notice starts, `entries()`, `size` and `has` of its key against what the design holds
then (the value left before it is heard). A step that changes no state is never a step of a walk:
Cache's `peek` is still taken after every step (the rig peeks every key), and CacheNotices' set of
the newest value again is driven by the rig after each of its own calls. `timer_never_set` is in Cache's `unseen` (from where it forks no walk reaches a rest). The
registry is two designs too: Registry walks `add`, its removal, an owner's close, a walk of the
registry's own iterator (one `next()` a step) and `snapshot()` (whose array is compared by identity
with the one before it, and by content after every step), and KeyedRegistry walks `set`, its
removal and an owner's close, comparing `get`, `has`, `entries()`, `values()` and `size`. The
Policy rig drives a real `under_policy` under a real `policy()` (the design's tries, its two waits
as the backoff list, no jitter, its deadline), a tick a second on the rig's clock: each try is held
until the design answers or fails it, the deadline's timer and each wait's are the rig's, and after
each step it compares the tries sent, what the run gave (the answer, which try's error, a
`TimeoutError`, STALE), whether the tries' signal aborted, and the timers pending. `wait_never_ends`
is in its `unseen`. Their main walks take a few seconds; their forks and walks told apart take about
2 minutes on a cold plan cache, most of it drawing the graphs of `walk_by_owner` at 3 adds and
`stamp_ignored` at 2 stamps.

The machine's rig of Lock runs the same way, beside them. The design bounds takes and seizes by
their own count (`MaxTokens`), apart from hand-offs, so a take or a seize after hand-offs mints a
token past `MaxTokens`, as real callers do (a lock taken once per recording or per build). The
rig's main walks are at 3 owners, 3 tokens taken or seized and 3 asks: three owners holding a stale
or the current token at once, tokens up to the sixth, two waiters in line, the head of the line
aborting with a waiter behind it, and a waiter behind a head that is served are all walked. Its
forks and walks told apart are at the model's 4 tokens taken or seized (`bug_sizes`), so the
model's own sizes are walked too. It drives a
real `lock()`: `take()` free and held, `seize()`, `acquire` that waits (with a signal when a later
step of the walk aborts it or its ticket is odd, so `acquire()` with none waits too), a waiter's
signal aborting, and `free` by the holder and by an owner whose token went stale. The last owner's
take of a free lock is `acquire(signal)`, so the fast path that takes at once is walked too. A take
and a seize that leave the same state are one step of the graph: the rig takes the seize on even
steps and the take on odd ones. After each step the code's microtasks run out, and it compares
`held`, each owner's token (the one the design's token stands for, and never a token the code gave
before), each ask's outcome (waiting, granted in the design's order, or rejected with its own
signal's reason), the abort listeners each signal holds (one while its ask waits, none once it
settled), no timer set and no message said. Then it takes steps that change nothing in the design
and compares again: `take()` while held gives null, an `acquire` whose signal already aborted
rejects with its reason, and a `free` of every token the code gave that does not hold the lock is
refused. `free_refused_while_waited` is in its `unseen`: it only takes a step away, so the code that
refuses that free differs on the rig's own walks. Its walks take about 10 s; its forks and walks
told apart about 50 s. It was proved by breaking the real code by hand: a take while held, a take, a
seize or a hand-off that gives a token again (a take or a seize whose count wraps at 3 or at 4, a
hand-off whose count wraps at 4), an `acquire` that ignores a signal already aborted, an `acquire`
of a free lock that waits or listens, an abort that keeps its place, removes the head or rejects
with another reason, a signal never listened to, a `free` of any token, a `free` that hands nothing
on, hands it to the newest waiter, leaves the waiter's listener, answers false or leaves the owner
set, a seize that gives the held token or drops the waiters, and `held` read from the tokens
minted; each was caught.

A planted bug that needs more than the rig's sizes give is walked at sizes of its own (`bug_sizes`
in the model's `rig`): `no_detached_check` at 2 leaves, so a region taken off twice before one
checkpoint is walked, and no render again (with the downloads slot's step, its graph at 2 leaves and
1 render runs the checker out of stack as it is drawn whole, and the bug needs no render). The rig also walks the design without the bugs, at each bug's sizes, through
every step it takes from each state where a bug adds one (`rig_clean_plans`: a step out of a fork
is walked once however many bugs fork there), and the code must take those as the design does: so
a bug the code has is seen, not only told apart from the planted one (a code that tears down twice
throws where the design ends once). Beside the design's state, a walk fails on an error nothing
caught, on anything said on the console's error channel with a code no step of the design says,
and on a warning no step gives.

Three test files hold a rig. The design's walks at the rig's sizes, `today` planted
(`formal-region-wake.test.ts`), run on every pull request in every engine, with core's browser
project: they find code bugs. The walks from where each bug forks, at its sizes
(`formal-region-wake-forks.test.ts`, about 11200 walks), and the walks that tell the code apart
from each planted bug (`formal-region-wake-apart.test.ts`, the rig's `apart`, which check the rig
itself, about 10400 walks) are too many for every pull request, so they run in Chromium only, in
their own job (e2e.yml `formal-rig`, part of `ci ok` when it runs), in six parts side by side
(`OGYGIA_FORMAL_RIG_SHARD`: each part takes every sixth planted bug, walks from where those fork
and tells those apart, so it draws each of their graphs once), after `check` (check takes the
runners first, and the parts run whether it passed or not): nightly, and when the formal area or a
rig changes, or the setup that renders their server markup (`.github/scripts/ci-plan-inputs.ts`
`formal_rig_job`). The plans are kept between runs under a hash of the formal area, the checker's
version and what was asked (`src/rig-worker.ts`), so a new checker draws them afresh; the run lets
the worker that draws them go as its server closes. A change to the runtime alone is walked by `formal-region-wake.test.ts`, in
`check` and `browsers`, and by the long walks the next night. Every other run leaves both files out (`OGYGIA_FORMAL_RIG=1` lets them in). Each
file says on the run's output how long its walks took, the first hundred and the last apart.

### `today`

`today`, in `src/models.ts`, names the planted bugs the code on main still has. A rig holds it to
that: it walks the graph with `today` planted and every step must match; then, for each other
planted bug, it walks to each step the bug adds (from a state the design without it shares) and on
to a rest, and the code must differ somewhere on the way. A bug no step of the rig can tell is
listed in the rig's `unseen`, with why; every other one the rig must tell, so a bug the code
really has cannot sit outside `today`. A bug `today` hides (planted beside it, it adds no step) is
listed in the rig's `hidden`, with why, and `test/walks.test.ts` fails the day it adds one, so it
is told apart once `today` changes. A key of `unseen`, `hidden` or `bug_sizes` that names no
planted bug of the model fails the run, so a misspelled one never reads as told.

The batch stream's rig, BatchStream, runs in Node beside KeptFacts' and walks the real client half
(`streamFrames` in `packages/core/src/runtime/frame-nav.ts`, over the frame store's parts) against
the real server half (`batch_stream` and `build_parcel` in
`packages/core/src/server/stream-regions.ts`). Each walk starts from a fresh frame store, sends one
batch of two holes and joins a hole to each part at once (`ensure`, with a fetch of its own). The
rig is the network: the client's request waits for its answer (a stream, a 503, a 404, or a request
that fails), a stream's body is the server's, and the rig holds each chunk the server writes,
handing it on only at the design's read; a break errors the body, an abort closes the page's
scope, and the server hears the body let go only at its own step. Each call's render waits on a
gate the rig opens with the design's outcome; the first slot's answer carries a `</template>` and
a parcel it forges for the second. A stall moves the fake clock by the stream policy's deadline,
and an answer and each read come a millisecond short of it since the last bytes, so a deadline the
code does not restart on bytes stalls where the design reads. After each step it compares how the
batch's promise settled, what the network holds, what each joined hole was answered and what each
address shows. Its walks (well under a second) run in core's `node` project on every pull request;
its forks and its walks told apart (`formal-batch-stream-forks.test.ts`,
`formal-batch-stream-apart.test.ts`, about a second) run in the `formal-rig` job's first part. A write the server makes to its stream after it was cancelled or ended throws inside
its own render map; a spy on the stream controllers' `enqueue` counts those throws (never the
rig's own body's), and the rig compares the count with the design's `closed` and nothing else, so
`late_enqueued` is seen. `LateDropped` and `ClosedDropped` are checked against plants: their flags
(`late`, `closed`) are set only by `late_written` and `late_enqueued`, so TLC holds each as far as
its plant can break it, and the rig compares `closed` through that spy and `late` through what the
network holds and what each address shows, where `late_written` writes its parcel.

The hydrate drain's rig, HydrateDrain, runs in Node beside BatchStream's and walks the real hydrate
turn queue (`packages/core/src/runtime/schedule.ts`). Each walk registers two fresh regions in their
order; the rig is the browser around the queue: it sends each region's viewport report
(`watch_viewport`) at the design's step, runs the drain's task (`scheduler.yield`) at the design's
step, and fires the drain's timer only at the design's, where the delay the code set must have run
out on the rig's clock. Time is the rig's (`clock.mono`): the design ages each turn on its own,
which one clock cannot do for turns asked in another order, so each walk's turns are asked at times
set apart in the order that walk ages them, and the clock reads the end of the hold of the last turn
aged. A turn not aged so reads as asked after now, as no turn of a page is (a turn asked within
48 ms of another cannot be past its 1 s hold while the other still waits for its snapshot), and the
waits' lengths are held by `test/schedule-turns.test.ts`, not by the rig. After each step it
compares each region's turn (none, waiting, given, or handed back as it left), whether its code
loads, whether its viewport snapshot is watched, whether a drain task is queued, whether a timer is
set, and `turns_counted`. Each walk ends with every region leaving and the drain run to rest. Its
walks (a few seconds) run in core's `node` project on every pull request; its forks and its walks
told apart (`formal-hydrate-drain-forks.test.ts`, `formal-hydrate-drain-apart.test.ts`) run in the
`formal-rig` job's first part with BatchStream's. The rig showed the design wrong in two places,
fixed there: a region given its turn stops loading its code (the drain's `stop_loading`) and its
snapshot stops (`stop_snapshot`), so it reports no scroll and holds no turn below the fold.

The vary tree's rig, VaryTree, runs in Node and walks the real vary store
(`packages/core/src/server/vary-store.ts`, its commit's body in `vary-commit.ts` and its plan in
`vary-plan.ts`). Two stores share the rig's backend and its `meta`, each on its own clock (the
first a tick ahead): the first takes the requests and evicts, the second evicts only. The backend
answers each call at the design's step: a root read (and every `meta` read) as it is sent, missing a
stored entry on a lagging backend when the design's walk did; a leaf read held until the design
lands it and answers it; each put held until the design lands it, fails it (`NotWritten`, an
unknown outcome) or loses it; the app's evict's mark, backend evict and `evicted` hook held for the
design's evict steps, while a commit's evicts again run whole in their step. Requests are the rig's,
each with a scope that owns its render; the commit's task timeout and its ticket's twice bound are
the rig's timers, fired at the design's step; the store's rules-tier holds (`StepHold`) keep a
joiner from hearing its flight, a visitor at the cap from walking again, and a commit from going on
past its puts, its end or its wait for its puts until the design's step. After each step it compares
the backend's entries (and the tags and ttl each was put with), the edge's copy, the evicts running
(the first store's, and the second's by its mark), each key's flight and count, each request's
ticket state, its wait, its answer and whether `vary_commit_unproved` was said for it, and the puts
each commit has out. Its walks (about a minute) run in core's `node` project on every pull request;
its forks and its walks told apart (`formal-vary-tree-forks.test.ts`,
`formal-vary-tree-apart.test.ts`, each planted bug its own test) run in their own job beside
`formal-rig` (e2e.yml `formal-vary-tree-rig`, Node only, whenever `formal-rig` runs), in four
parts, each part every fourth planted bug. Drawing those bugs' graphs is nearly all of the time,
so each plan is kept on disk as the browser rigs' are (`src/rig-worker.ts` `plan_for`): a part
that draws them all took 16 to 41 minutes on CI inside `formal-rig` (about 7 minutes on an M1 Pro),
and a run over an unchanged formal area draws none (about half a minute). It found two bugs in the
code, fixed before it landed: a commit planned only the nodes past its walk, so a walk whose node an
evict took out since stored a leaf no walk reaches; and an evict's "done" mark overwrote the
"running" mark of an evict still running (now it puts that mark back). It showed the design too fine
in one place, fixed there: the first process's evict answers its mark, bumps the fence and drops
the flights in one step, with no await between them, and an unshared one bumps and drops as it
starts. Two planted bugs are unseen, each held by `vary-store.test.ts`: `remote_id_collides` (the
rig's backend holds one resource) and `joiners_unbounded` (a released joiner meets the cap only as a
key's third render, and the design's graph at three requests overflows the checker's stack as it is
dumped).

The page retry rig, PageRetry, runs in Node beside HydrateDrain's and walks the real retries of a
page's holes (`HoleRetries`, `packages/core/src/runtime/hole-retries.ts`) under the page's own
policy (`region_fetch`: 3 tries, the design's `Attempts`), its budget's floor the design's
`Budget`: 3, not the policy's 2. The clock stands still, so a give-up at 2 would leave the budget
spent for good and every later try would give up too; at 3 a try still goes out after a give-up, so
what a give-up leaves behind (no hole still in the page's list) is walked. The rig is the page's holes, calling it as core.ts's do: a first ask is `tried()`, an answer `answered`, a
failure `wait`, a hole of the try that sends nothing `left`, and a hole that leaves aborts its wait
and is then `left` (core.ts's teardown). The page's timer (its try, or the try's deadline) fires
only at the design's step, and the short random delays before the holes an answer lets go ask run
within the answer's step. The clock stands still (`clock.mono`), so the budget's window forgets
nothing, as the design's constant `Budget` does not. After each step it compares the page's phase,
its tries, the holes its try went to and those of them that failed (read from its machine through
`observe()`), the budget it holds spent (what it asked of its `retryBudget` and gave back), whether
its one timer is set, and what each hole was told (still waiting, let go to ask, or given up). Its
walks (a few seconds) run in core's `node` project on every pull request; its forks and its walks
told apart (`formal-page-retry-forks.test.ts`, `formal-page-retry-apart.test.ts`) run in the
`formal-rig` job's first part with HydrateDrain's. `try_timer_lost` is `unseen`: it only takes the
page's try away, so the design with it takes no step the design without it does not, and the rig's
own walks compare the page's timer at every step. A 429's `Retry-After` is time, which the design
does not count, so no hole asks to wait longer. The rig showed the design wrong in one place, fixed
there: a lone try goes to the hole that began to wait first (the code's list of waiters, as the
design's own words said), not the hole with the lowest number. It was proved by breaking the real
code by hand: the tries run out one late, the budget's refusal ignored, a try with no hole waiting,
a lone try to the last waiter, a handed-back try with a failed hole handed back anyway, a handed-back
try keeping its spend or counting as a try, a failed hole of the try not counted, an answer letting
only the lone holes go or keeping its spend, a give-up letting only the first hole go, a give-up
that keeps its holes in the page's list, no deadline,
and a calm page that starts no wait for a failure; each was caught.

The page lookup rig, PageLookup, runs in Node beside HydrateDrain's and walks the real page lookups
of a process (`Lookups.look_up`, its waiter, `settle` and the write-off in
`packages/core/src/server/render-page.ts`, with `lookup_opened`, `answering_lookup` and
`lookup_fetched` in `page-facts.ts`). Each lookup is a hole request of its own for a page of its own,
asked through `prepare_render_page` as the islands endpoint asks. Kit's fetch is the rig's, as Kit
runs its own data request: ogygia's handle answers it (`answering_lookup`) with the upstream's
answer, which waits on a gate the rig opens at the design's step (Kit data, or a 503 for a failed
load), and an abort rejects the fetch at once while the answer runs on. The code's cap is
`PAGE_LOOKUPS_AT_ONCE` (8), not the design's `Max`, so each walk starts with the other places held
by loads of the rig's own lookups that gave up and never end or get written off: the places free and
the places held by given-up loads are then the design's. Every timer is held and named by what set
it (the line's deadline in the queue, a lookup's deadline or its load's write-off in `look_up`), and
fired only at the design's step. The design gives up lookups in any order, which one clock and one
5 s deadline cannot, so each walk's lookups ask at times set apart in the order its deadlines come;
a lookup's deadline timer must be due exactly at its deadline, and the line's by then. The design
takes a request that ends and a deadline as one step, so every walk is walked twice, giving up by
the request at even steps and by the deadline at odd ones, then the other way round. After each
step it compares each lookup (idle, waiting, loading, answered, or the miss it said, which tells a
stuck miss, a failed load, a request that ended, a deadline in line and a deadline while loading
apart), its load (started, running, given up holding its place, written off, ended), whether its
data request was aborted, its deadline and write-off timers, the write-off said, the places held
and the line's timer. It walks two sizes. At 3 lookups and 1 place (the
model's `rig`), a load freed but still counted as given up shows; at 2 places it never does, since
a fourth lookup would have to ask. At 1 place the rig's own loads hold every other place and never
end, so no load ends while another of the design's holds its place; the test walks 2 lookups and 2
places too (49 states, 98 steps, 182 pairs, 74 walks, under a second), where one does. Every load's
data request is answered by ogygia's handle: a load whose handle never answers frees its place once
Kit's fetch settles, which an abort settles at once, so its give-up and its end are one step, and
that branch is `render-page-bounded.test.ts`'s. Its walks (about 10 s)
run in core's `node` project on every pull request; its forks and its walks told apart
(`formal-page-lookup-forks.test.ts`, `formal-page-lookup-apart.test.ts`) run in the `formal-rig`
job's first part with HydrateDrain's. `no_deadline` and `no_write_off` are `unseen`: each only takes
a step away (and a request that ends takes the deadline's steps), and the rig's own walks compare
both timers at every step. The 60 s write-off fires by the step alone and the clock goes back between
steps, so the waits' lengths are `render-page-bounded.test.ts`'s. The rig found the design and the
code the same. It was proved by breaking the real code by hand: a stuck process seen one load late,
or with one given-up load too few, or never; a lookup in line with no deadline; a given-up load not
counted given up; a give-up that does not abort; an answered lookup counted given up; a place never
released; a load freed but still counted given up; no write-off timer; a write-off that frees
nothing; no deadline while loading; a deadline counted from the load's start; a request that ends
and does not settle its loading lookup or leaves its lookup in line; a lookup gone from the line
saying the wrong miss; an answer that frees no place; a settled fetch that frees the place while the
handle still answers, or a handle answering not marked; an answer that closes the newest open
place, not its own, while its own is open (only at 2 places); and a give-up that frees its place at
once.
Each was caught. A lookup that ignores the line when it looks for a free place was not: a lookup
waits in line only while every place is held, so it is the same code.

The island code load rig, IslandCodeLoad, runs in Node beside PageRetry's and walks the real
loading of an island's code (`import_entry`, `packages/core/src/runtime/entry-locations.ts`, over
`import_file` and `import_again`, `import-again.ts`) at 2 islands, 2 asks, 2 rounds of the
rollover (the policy's own waits, its rounds the design's) and 1 deploy; from where
`gone_target_fails` forks, at 1 ask and 2 deploys (its `bug_sizes`), so a file a second deploy took
is walked too. Each walk is a page of its
own: its entry, its builds' files and its map sit under a folder of the walk's, so nothing the
runtime keeps of one walk's files is another's, and each walk's `say` is a sink of its own (the
build's macros make `say` the trusted maker, so the rig wraps both), so the reload said once per
page is said once per walk. An island asks as core.ts's wake does, inside a context of its own
(`AsyncLocalStorage`), so its HEAD, its wait between rounds and its fallback report are told apart
from another island's. The network is the rig's: an `import()` (code-origins.ts `import_code`)
waits for the design's step and keeps its answer for that URL, as a browser's module map does, and
its timing entry is heard as it lands, as Chromium gives it; a map read and a HEAD wait the same
way, and each must be asked with the design's cache mode (the map `no-cache`, a HEAD `no-store`).
The page's timers inside an island's context are fired only at the design's step. After each step
it compares the downloads out (one per file at most, under the URL the design names: the file's
own, or its retry mark), how often each file's module ran, the map read out, each island's HEAD,
its timer and its wait (the rollover's backoff for its round), each island's answer (waiting, woke
on which build, or failed), each island's fallback reports since its ask (`on_entry_fallback`,
with whether the move woke it) and the reloads said. A rest is no island waiting, so a walk goes
on until what a step started shows in each island's answer. Its walks (half a minute) run in core's `node` project on every pull request; its
forks (`formal-island-code-load-forks.test.ts`, every sixth planted bug a part, each bug its own
test) run in every part of the `formal-rig` job, and its walks told apart
(`formal-island-code-load-apart.test.ts`) in the first part with PageRetry's.
It found two bugs, fixed in #3079 and planted since: `head_drops_read` (#3077), an island whose HEAD
finds its file gone let the map go with a read another island had out, so that island's round read
as an unreadable map; and `gone_target_fails` (#3078), a file the map named that a later deploy
took failed its island, since nothing read the map again.

The late stream's rig, LateStream, runs in Node in the router's own tests and walks the real
`stream_document`, `until_drained`, `merge_chunks`, `page_slot_chunks` and `late_region_chunks`
(`packages/router/src/stream.ts`), composed as router.ts composes them. The page generator is the
rig's: its first yield is taken before the stream starts, as router.ts takes it into the shell,
and each later chunk waits on a gate the rig opens with the design's outcome (a yield, a return or
a throw); it counts the chunks it began and notes when its `finally` ran. Each late region's
promise is the rig's, settled at the design's step (a value that cannot bake is a number, which
`bake_yield` refuses), and a region that registers another hands it to
the request's `take` once. The request is a real request's scope (core's `request_scope`), closed
when the design's request ends; the visitor leaving is a cancel of the body. Core's view is watched
for it as the handle watches it, by an owner of `f:` whose `viewed` the rig records: the page reads
`f:page` as it yields each chunk after the shell and a region `f:r<n>` as it settles with html, the
body read to its end ends the scope as core's `own_response` does, and the rig compares what the
owner was told with the design's `counted`. A hang is a gate never opened. The rig reads the
body as it is written, and after each step compares what it carried (the shell, each page chunk,
each slot's html or card, the tail), whether it ended, what was written after the stop (a spy on
the stream controllers' `enqueue` counts refused writes), how many chunks the page began, whether
its `finally` ran, every `late_region_failed` said, and the rejections no one handled (the rig
alone hears `unhandledRejection` while it walks). Its walks (about 2 s) run in the router's
`check` on every pull request, which reads the formal area (its `turbo.json`); its forks and its
walks told apart (`formal-late-stream-forks.test.ts`, `formal-late-stream-apart.test.ts`, about 5
s, with `writes_after_stop` walked at two page chunks so the deepest stop is walked too) run in
the `formal-rig` job's first part. It tells every planted bug not in `today` or `unseen` apart,
and its `today` is empty. Any throw in the chunk path (the page generator's, or a late region
whose value cannot bake) dropped every late region still pending, and a region that cannot bake
got no card of its own: the page slot got it
([#2942](https://github.com/ogygiajs/ogygia/issues/2942)). Each source now makes its own failure
its own slot's card (`page_slot_chunks` the page's, after the generator ended; `late_region_chunks`
a region's, its bake included), so the others stream on, and the rig holds `throw_ends_all` on
main. A late region nested inside the page slot is the exception: the page's card replaces the
slot and the region's slot with it, so the client drops that region's chunk (known limit, [#2972](https://github.com/ogygiajs/ogygia/issues/2972)). A request that ended left the body open
([#2939](https://github.com/ogygiajs/ogygia/issues/2939)): the stream stopped writing and never
ended it; it now errors the body with the stop's `AbortError` (a cut page is never read as whole),
and the rig, which reads the body to its end or its error, holds `left_open` on main. The page was never ended after the stop
([#2941](https://github.com/ogygiajs/ogygia/issues/2941)): `page_slot_chunks` read the generator by
hand and ended without ending it; it now closes the generator's owner (`own_page`, a child of the
request's owner, as the rig makes it) however it ends, so the rig holds
`never_ended` on main. Two were one class with one cause, now
fixed: each layer (`until_drained`, `merge_chunks`) asked its source for the next chunk before it
yielded the last one, so after a stop a next was still out that the page answered (asked again,
[#2940](https://github.com/ogygiajs/ogygia/issues/2940)) or threw into with no wait left to hear it
(unheard, [#2943](https://github.com/ogygiajs/ogygia/issues/2943)). Both layers are now one race
that asks a source again only once its last chunk was taken, so the rig holds both on main.
`asks_after_stop` is `unseen`: it forks at the stop itself, which shows nothing, and the walk from
there to a rest ends the page with a throw; code that asks the page after the stop differs on the
rig's own walks, at the first page chunk after it; walking it at two page chunks tells it apart no better. It was proved by breaking the real code by hand: a rejection
written as text with no card, a stream that closes with no tail, `until_drained` taking no region
after a chunk, a value that cannot bake thrown up the chunk path (before #2942's fix), a page throw
not made the page's own card, and a next of the late regions' marked as heard; each was caught.

Only a model with a `rig` has its `today` held to the code. Every other model says why it has none
(`unrigged`), and its `today` is what was read from the code by hand, which nothing checks. Even a
rig holds a `today` bug only as far as its own stand-ins let the code differ: ImageBuildEnd's two
(`shared_output`, `other_write_unheard`) hold through the rig's own Kit, which has one output folder
by construction and hears nothing from another plugin's failed `writeBundle`, so they are assumed
from Kit's behavior, not held to the code. A `today` entry's `note` says so. The
type says it (a model has a `rig` or an `unrigged`, never both, never neither), and `pnpm formal`
prints which, per model: the rig table above lists every model with a rig, and the other
machine models are unrigged.

## Read a trace

Each caught bug writes `traces/<Model>.<bug>.txt`: what the bug is, the property it breaks, then
every step from the start. A step is named by its action (`ObserverHearsAndMoves` reads as
"Observer hears and moves") and lists the variables it changed, before and after. The first step
lists them all. A broken liveness property ends with the loop the run goes round for ever ("Then
it goes back to step 8"), or "Then nothing more happens, for ever" when it stops short.

## Decided by a model

- **A move inside a move.** `go()` is synchronous and answers at once, and a cleanup's throw is the
  move's, so a move made inside app code that a move called runs at once. What hears moves does
  not nest: a move made while observers are being told is told after the move being told, to every
  observer (`designs/Moves.tla`; the code used to tell it at once, inside the first observer).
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
- **A module that throws after its region left is said.** A load a teardown made STALE still
  lands, and its module's code still runs (`late`). The rig found the code dropped what it threw:
  the wait was STALE before the module failed, so nothing listened. AGENTS.md: every failure is
  handled with a reason or reported with a code, and a broken module is the app's bug however late
  it lands; a download that failed stays quiet, as before.
- **A component's effects run before the teardown checks its own code queued.** Svelte queues
  their run as hydrating begins, before the component's code runs, so a region another region's
  component took off the page is torn down after that component's effects ran (the rig holds the
  code to this order).
- **A component that throws runs up to three times**: hydration's strict attempt, its recovering
  attempt, then Svelte's own client render when that throws too. The app's code (and whatever it
  does to the page) runs each time; the design takes each as its own call.
- **A first effect or a later render that takes its own region off the page and then throws is
  said.** The rig found the code dropped it: the region's teardown unmounted the island before
  Svelte's boundary handed the throw to its `onerror` (a microtask after the throw), and Svelte
  drops it once the boundary is gone. The island's unmount now hands a throw its boundary took on
  first: a render's is said as `region_rerender_failed`, a first effect's as a failed hydrate;
  neither tells `regionFailed` (the region is no longer the page's). AGENTS.md: every failure is
  reported with a code.

- **A component that throws on every attempt leaves the server markup as it was.** The rig did not
  compare what a failed hydrate leaves; now the design says it (`FailedKeepsMarkup`, planted
  `failed_hydrate_wipes`) and the rig compares the region's markup at every check. The code left
  the region empty: Svelte's recovering hydrate clears it before its client render, which threw
  too. `region-wake.md`: on `failed`, "the server markup stays as it is", and 4.4 replays a held
  click onto it. The code now puts back the nodes the region held before the first attempt. A
  first effect or a later render that throws is not this: its island was live, and it is taken
  down, its markup gone (#2376).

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

- **More than one process.** SignedHop's replay memory is one process's, as the code's is: the docs
  promise no replay record across instances, so no design says one. A call captured and sent to
  another instance of the same app (the same audience) is bounded by the window alone: audience
  binding stops only a replay at another app.

## The core runtime's designs

- **RegionWake** (`designs/RegionWake.tla`, from `flows/region-wake.md`): regions put on the page,
  taken off, moved, a page navigated away; a wake that waits for a slot of the downloads line
  (`load-scheduler.ts`: it comes in a later task, so the region may leave, move or the page navigate
  away meanwhile, and a slot that comes once its lifetime ended is handed straight back), asks for
  its code, loads it (its module's
  own code runs), waits for its turn and runs its component's code (up to three attempts), then
  its effects; inside each piece of app code the app may take any region off the page, put one
  back, touch another or navigate away, and a module or component may throw. Teardown checks run
  in the microtask checkpoint, and what a lifetime had in flight goes STALE but still lands. It
  says a live island is its lifetime's own (`LiveInItsVisit`) and made live only on the page
  (`MountsOnPage`), a lifetime mounts once (`WakesOnce`) and ends once (`EndsOnce`), a region off
  the page is at rest once torn down, holding no place of the downloads line (`LeftAtRest`), every failure of the app's code (its module,
  its component, its first effects, a later render) is said, a STALE one too, and a lifetime whose
  island failed rests in `failed`, never quietly `cold` or `awake` (`FailureSaid`), a region whose
  wake failed holds no island (`FailedHoldsNothing`), and a wake settles (`WakeSettles`). Its first
  effects that throw fail the wake (said as a failed hydrate, the island taken down); awake, the app
  changes a value the island reads (at the top of a task) and its render runs again, as app code: a
  throw there is taken by the region's boundary, said as `region_rerender_failed`, and the island is
  taken down, its wake failed (#2376). A lifetime that failed before its island went live shows
  the server's markup (`FailedKeepsMarkup`). Every `regionMount` gets exactly one
  `regionUnmount` (`MountsPaired`, from the plugin docs' hook table): the design keeps one number
  per region (`hooked`, mounts told less unmounts told), which each step moves as its wake starts
  or is over, so in the design it is a function of `wake` and adds no state; the planted bug
  `failed_keeps_mount` drops the unmount of a wake that fails. The other hooks and events a woken
  region tells (`regionHydrated`, `ogygia:hydrated`, `data-hydrated`) are steps of the design the
  rig counts per lifetime (above), not variables of it: counters per lifetime nearly doubled its
  states (201159 to 363538) and its run (29 s to 68 s), so they have no property or planted bug of
  their own; the rig is held to them by code plants (the PR lists them). It does not say
  yet: `offline` and `retrying` (a download
  that fails and is tried again), `wake="visible"` and the other schedules (one "fires" stands for
  each; every schedule arms the same capture, so none walks without it), held clicks and their
  replay, a value changed inside other app code (Svelte runs that render inside the flush the other
  code runs in, an order the design does not take), a live region (`live`: its first effects fail
  its hydrate in `live-program.ts`; `region-rerender-said.test.ts` holds it, no design does), a
  region nested in another's island, or a lake around the region.
- **RegionHole** (`designs/RegionHole.tla`, from `flows/holes.md`): a hole's fetches, a twin's
  answer, a write at its address, a retry and a refresh that re-mints its address, over the frame
  store's newest answer at each address. It says an answer painted is for the hole's address now
  (`ForIt`), only an answer changes what it shows (`OnlyAnAnswerChangesIt`), no retry runs over an
  answer for its address (`NoRetryOverAnswer`), a hole off the page is at rest (`LeftAtRest`), a
  hole that failed has said so (`FailureTold`), only a hole with no answer for its address on
  screen fails (`FailsOnlyUnanswered`, 5.3, 5.10), a STALE failure says nothing (`ToldOnlyItsOwn`,
  5.7), and a fetch settles (`Settles`). Of views (the core docs' views page), it says the view id
  a hole's fetch sends is the browser's, never one a stored page carries (`ViewPerVisitor`), and its
  view counts none of the names its capability's `seen` carries (`SeenDedupes`); `seen` holds the
  page's reads by the hole's mint, so a name read after it, or past its 512 bytes, is counted twice,
  a limit the design leaves out. An answer from anywhere may land while the hole's own fetch
  is out; the store keeps it, a hole bound to the address paints it, and the hole's own answer that
  lands later is older and dropped. Its steps are the code's, as its rig walks them: the schedule
  fires only while armed; a refresh fetches the new address at once (a revalidate) when the hole is
  bound to one, and only moves it when not; a hole put back with nothing for its address asks it at
  once; a fetch the hole no longer waits on was called off, so it lands as nothing. Its refusal is
  a final one, and is not held at the address once the hole heard it (5.4, #1752): the next ask
  there fetches; a refusal held for a later ask is the page's early start's, which nobody heard
  (`early-holes.test.ts`), and a 403 naming another build, asked once more, is left out. It does
  not say yet: twins as holes of their own (5.5, a twin that
  leaves keeps the other's retry: the design has one hole, and a twin's answer is one step; holding
  5.5 needs the design over several holes sharing a flight per address), `offline` (a fetch that
  fails while the browser is offline waits for `online`), batches (one fetch for many holes) and
  streamed answers (BatchStream's), or a hole's island waking (that is RegionWake's). A hole that failed waits for
  the page's try (#2394) or is given up with the page's other waiting holes (`retrying -> failed`);
  `MaxTries` stands for the policy's tries as one hole sees them, and the page's shared budget, its
  batch of waiting holes and the try a hole hands back are PageRetry's. An answer is painted with
  the address its fetch asked. A frame its old address handed before a re-mint and still queued,
  or still waiting for its sheets or `answerParsed`, is STALE in the code as in the design: it
  paints nothing (`ForIt`, 5.8; hole-lifecycle › an answer from its old address that lands after a
  re-mint paints nothing…).
- **LiveTick** (`designs/LiveTick.tla`, from the live regions docs): one live region's ticks (a
  static value at an address, with a data version, as transport writes it; a value with no
  address; an interactive value whose island's code lands later), answers written at an address
  from elsewhere, and the region taken off the page and put back, over the frame store's newest
  answer at each address. It says a region on the page shows the newest answer for the region its
  value is (`ShowsItsValue`: "shows the first tick, then follows"), listens at that address once
  and nowhere else, not at an address it left and not off the page (`ListensWhereItShows`), never
  replaces an answer with an older one for the same region (`KeepsNewest`), and an island it
  hydrates ends up live or let go (`Settles`). A static value at another address, or none, is a new
  visit, whose subscription ends with it; what is on screen keeps the order and the address it was
  painted at, past a leave. Each app step is the code's whole answer to it (the rig sees no state in
  between). It does not say yet: answers with no data version at an address whose others have one
  (the order is not transitive there, and a put-back region can paint its last value over the
  store's answer, #3094; its counterexample takes three stamps, past the rig's two, so modelling
  it needs `bug_sizes: { <bug>: { MaxStamps: '3' } }`), a value that never went through the store (a tick that takes a ticket of
  its own), an interactive value's own props pushed to a live island, a failed island, or what the
  island's code does (RegionWake's).
- **PageRetry** (`designs/PageRetry.tla`, from `flows/holes.md`'s retrying and #2394): the page's
  failed holes waiting for its one try (`runtime/hole-retries.ts`, the `page-retry` machine), over
  three holes that ask alone or ride a batch, the policy's tries and the page's budget. The try
  goes to every waiting hole that rides a batch, else the one that began to wait first; a hole the try went to
  sends its ask or hands the try back (it waits to be seen or clicked, or it left the page); a try
  out past the server's deadline counts as failed. It says the budget the page holds spent is the
  tries that failed and the one out, so a try handed back costs nothing (`BudgetOnlyForFailed`),
  the tries the page counts are only those that failed (`CountsOnlyWhatWasSent`: no try is lost to
  a hole that sent nothing), a calm page leaves no hole waiting, so a give-up and an answer let
  every waiting hole go together (`LetGoTogether`), and every waiting hole asks, is given up or
  leaves (`Settles`). It does not count time: the backoff, the spread a 429's `Retry-After` asks
  for, the short random delay before the holes an answer lets go ask, and the 17 s deadline are one
  step each. Its budget is one constant (`Budget`) for the whole run, while the code's grows with
  each hole's first ask (`HoleRetries.tried()`): it is the larger of the policy's `floor` and its
  `share` of the first asks, counted within its `window` when it has one. So the model never shows
  a page whose later first asks let it retry more than `Budget` times, nor one whose budget shrank
  as first asks left the window. A hole let go to ask, or one that handed the try back, is done here (what it asks
  next is RegionHole's).
- **IslandCodeLoad** (`designs/IslandCodeLoad.tla`, from the client islands and SPA router docs,
  the words of `island_load_failed` and `chunk_reload_needed`, and the JSDoc of `import_entry`,
  `import_again`, `retry_url` and the `rollover` policy): how the page loads an island's code
  (`runtime/entry-locations.ts`, `runtime/import-again.ts`, the `import-again` machine), the one
  step of the network's RegionWake takes for a load. Two islands of one entry whose page came from
  build 1, up to two deploys that each make the next build current and keep the earlier builds'
  files or not, and the network's answers: a download that lands, drops, is gone (404), or comes and
  fails for a file it imports; a map read that names any build so far or cannot be read; a HEAD
  that says the old file is there, gone, or gets no answer. Each file has one load out, joined by
  every island asking for it and kept once it lands; a retry asks under a fresh URL; a load whose
  own URL got no response asks once more at once; a retry whose own file came and still failed is
  stuck, said once per page. An island whose file failed recovers in the rollover's rounds,
  each by the map (one read out, shared, kept until an island that went by that copy lets it go):
  a map that names another build's file, or from the second round any file, is imported at once,
  its own file there or not (the islands docs' retry with the current build's file, which wins over
  the SPA router's "runs its own build's code throughout": that is the page's navigation, not a
  failed island file); in the first round a map that names its own file is not imported again.
  Unless an import woke it, the island asks whether the file the map named is gone: gone, it lets
  its own copy of the map go (never a read out, nor a later copy) and waits for the next round;
  there, or no answer, the failure stands. It says that an island runs another build's file only once a map named it
  (`OtherBuildOnlyNamed`), that an island fails only when a download, a dependency or the map
  failed it, never for a file gone after a deploy alone (`FailsOnlyWhenHurt`), that a reload is
  said only for a file whose dependency failed (`ReloadOnlyWhenBroken`) and once per page
  (`ReloadSaidOnce`), that a retry never asks under a URL asked before (`FreshUrl`), that a round
  goes by its own read of the map (`RoundsHearTheirRead`), and that every island waiting wakes or
  fails (`Settles`). DeployThaw is a producer telling its peers of its own deploy; here the page
  outlived its build. Not modelled: the browser offline, an entry with no known file (the page's
  build map), a timing entry that lands after its import failed or never, a module that throws as
  it runs (RegionWake's), the wake's own tries after a failed load (here the app asks again), and a
  second entry (its files and loads are its own; the map read and the map kept, shared, are here).
- **HydrateDrain** (`designs/HydrateDrain.tla`, from `flows/region-wake.md`'s turn): regions that ask for their turn, scroll into or out of view, load
  code, and leave. It says one turn is given per task (`OnePerTask`), the view first
  (`ViewportFirst`), a region that left holds no turn (`LeftHoldsNoTurn`) and every turn asked for
  is given (`Served`). It does not count time: the 48 ms snapshot wait and the 1 s hold for the
  view are one "the timer fires" step each, so it does not say how long a turn waits.
- **BatchStream** (`designs/BatchStream.tla`, from the JSDoc of `streamFrames`, of the frame
  store's `release` and `fail`, of the `stream` policy and of the server's `build_parcel` and
  `batch_stream`): one batch of holes answered in one streamed response, a hole joined to each
  part. The server answers with a stream (each call renders and its parcel goes out as it settles,
  then the done mark), a server error or a 429 (every part fails), another refusal or no answer
  (every part is missed); the client reads what the network hands on, and the batch ends at the
  done mark, a body that breaks off, the page that sent it ending, or a stall (sending or reading).
  The client lets go of the body as it ends, what the network still holds is lost, and the server
  hears it, so a render that settles after drops its parcel. The first slot's answer carries a
  `</template>` and a parcel it forges for the next slot. It says the batch's promise never
  rejects (`NeverRejects`), no part is left promised once it ended (`LetsGo`), a stall ends it
  (`GivenUp`), a joined hole is answered with its own part, asks on its own when the part was
  missed, and fails only when the server failed the batch (`Answer`), an address shows only its
  own slot's answer (`OwnSlot`), nothing read after it was given up is written (`LateDropped`), no
  parcel goes into the server's closed stream (`ClosedDropped`), the done mark goes out once no
  call renders (`DoneLast`), and the batch and every joined hole settle (`BatchSettles`,
  `ReaderSettles`). It does not say yet: a navigation that holds the batch on for its own page (one
  page: an abort is its end), the grouping into batches (`send_batches`, `join_batch`), an answer
  redirected away (HOLE-TRUST), a part a hole fetched on its own landing first, the order parcels
  go out in (each as it settles: the network step takes them in the order they settle, so a server
  that held a fast part behind a slow one is not seen), a server whose request ended before it
  began, a body that ends with no done mark, or the devtools events and the `holeAnswered` and
  `holeBatchMissed` hooks.
- **LateStream** (`designs/LateStream.tla`, from the JSDoc of `stream_document`,
  `error_card_html`, `late_region_chunks` and `until_drained`, and AGENTS.md): a streamed page's
  late parts, as router.ts composes them for a GET page with a page generator and late regions
  (`stream_document` over `until_drained`, over `merge_chunks` of `page_slot_chunks` and
  `late_region_chunks`). Each part goes out as it settles: a page chunk, a region's html (which may
  register a region of its own, taken after that chunk), a region's error card (it rejected, or its
  value could not bake), or the page's error card when the generator throws; once every part settled, the tail goes out and the stream
  closes. A part may hang; the visitor may leave (the body is cancelled) and the request may end.
  It says a request that ended leaves no body open (`EndsWithRequest`), nothing is written once
  the stream stopped (`NothingAfterEnd`), the page is asked for no chunk once it stopped
  (`NotAskedAfter`) and is ended once the chunk it was making is made (`SourceEnds`), a throw in
  the chunk path after the stop is no unhandled rejection (`Heard`), a page that throws gets its card
  (`Carded`), a slot shows its own part (`OwnPart`), the stream closes with no slot left unfilled
  (`Drained`), and the tail goes out exactly when it closes (`TailLast`). How far a stop has yet
  to reach down the layers (`lag`) is the code's own mechanism, written so the planted bugs the
  code has today match it step for step. It does not say yet: a page with no generator or no late
  region (one source, not merged), a page chunk that registers a region (`until_drained` takes
  after every chunk, the page's too, but a region the page's owed step registered would be work
  that step starts, which only the app may start), the bytes of the shell and the tail, what a
  card says, a page yield that fails to bake (a throw in `page_slot_chunks`, as the generator's own
  is), a source whose cleanup throws, the status and headers, a page that fails before the stream
  starts (its first yield cannot bake, or the document throws: router.ts ends the generator through
  its owner, `own_page`, before any step of this design), or backpressure.
- **Lakes** are not modelled: the docs promise no ordering between a lake's regions beyond what
  RegionWake and HydrateDrain already say of each region.

- **A mapping narrowed by state.** A property maps the design's state into its promise's words
  (`P!Heard(caller[c] = "waiting")`); the run holds where it leads from, the elements it ranges
  over and the temporal shape, but not what each word reads. A mapping that adds a condition of
  state (`caller[c] = "waiting" /\ Cardinality(...) > 1`) narrows the property unseen, unless a
  planted bug shows outside it or a rig holds the design to the code. Promise-owned mappings were
  denied; this limit is bounded by the model's pinned state count (`m.states`) and its rig, and is
  superseded as models port to `anumana` (no pinning test).
- **What calls app code, for designs other than regions.** `APP_MOVES` and `AppCode` are
  region-shaped (a region's place, its wake), and a model says it calls app code by naming
  `app_calls`, with `APP_CODE` keeping the kinds apart from it. The router's and the server's
  designs (later rounds) call app code of other shapes (a load, a hook, a handler): they generalise
  `APP_MOVES` to their own moves, and derive from the design whether it calls app code at all.
  Generic `APP_MOVES` was denied; this limit is bounded by the model's pinned state count
  (`m.states`) and its rig, and is superseded as models port to `anumana` (no pinning test).
  The server core's designs (KeptFacts, RenderCache, PageLookup) call none the run needs to hold:
  each step of KeptFacts is a request the app sends, a render RenderCache runs only returns or
  throws (what it reads is its outcome), and a page load that PageLookup waits on is the upstream's
  step, owed to end and never inside another.

## The server core's designs

- **KeptFacts** (`designs/KeptFacts.tla`, from INVARIANTS.md KEPT-FACTS and the changelog of
  #2458): one page, on a route that keeps facts, one a universal load can change, or one the build
  does not know (dev); each visitor one browser, whose page render begins (noting the write world
  for its browser, its loads reading the visitor's data) and answers 2xx or not, whose write (a
  POST through ogygia's handle) begins, changes the data and ends, and whose holes ask for a
  version of any visitor's data (a forged one too), alone, in a batch whose holes all carry it, in
  a batch whose holes carry two versions, or from a remote call; time passes a tick at a time. It says a hit gives the asking
  visitor's own facts (`OwnVisitor`), of the version asked (`ItsVersion`), from a page that
  answered 2xx (`FromAnswered`) on a route that keeps them (`OnlyKeptRoutes`, never a universal
  load's, never dev), with no write of its browser begun or ended since its render began
  (`NoWriteSince`), within the keep time (`WithinKeep`), only for a request the table lets read
  (`ByTheTable`: a remote call or a batch of two versions never), and that a hole of the visitor,
  alone or in a batch whose holes all carry its version, asking for facts kept that way is a hit
  (`HitsWhenKept`, so a write of another browser leaves them, and a batch reads them). It owes nothing: every step is a request or time. The write world (`world.keyed()`) is
  kept as each browser's count of moves, as one browser at a time reads it. It does not say: the
  heap cap (the least recently used go first: a miss), the write world's 4,096 browsers (past
  that every kept page view is out of date: a miss), two visitors of one browser, a refresh that
  replaces facts at the address it kept them (one page view per visitor: two made 538794 states,
  41 s), more than one page, or what a hit renders (its parse, the lookup's mask, the keys checked
  against the build: `render-page-kept.test.ts`).
- **RenderCache** (`designs/RenderCache.tla`, from the JSDoc of `cached_render` and
  `render_cache_key` in `packages/core/src/server/render-cache.ts` and the flags docs'
  caching page): calls for one region, one after another, each under its visitor's session key (or
  none) and cached or dynamic, that hit what is kept, join the render in flight for their key, or
  open the key's flight; a call waiting on a flight that leaves; a render (owed) that ends with
  HTML, HTML that read the visitor, null, a throw, or HTML heavier than the cache; and a whole ttl
  passing. It says a call's answer was rendered for its own key (`OwnKey`), a dynamic call renders
  its own and its render is never kept or shared (`RendersOwn`, `NeverShared`), calls wait on one
  render of a key at most and a cached call for a key rendering joins it (`OneInFlight`, `Joins`),
  null and a throw are never kept and every call that joined a render gets what it gave
  (`NeverKept`, `SharedAlike`), a flight's signal aborts exactly when no call waits on it
  (`StopsWhenAllLeft`), a render that read the visitor is kept only under a session and a visitor
  with none gets only their own (`KeptOnlyNamed`, `OwnVariant`), the weight kept stays in bound and
  the least recently used goes first (`Bounded`, `LeastRecentFirst`), a call for a key kept is
  answered at once with it and only within the ttl (`HitsWhenKept`, `WithinTtl`), each call that
  answers or fails is told `hit`, `miss` or `none` once, as the JSDoc says (`Told`), and every call
  waiting ends (`Settles`). 33674 states, twenty planted bugs. `today` is empty: a call whose
  render was too heavy to keep is told `none`, not `miss` (`over_told_miss` plants the old bug,
  #2905), and a call whose own render runs alone (a dynamic hole, or one that joined a render that
  read another visitor) and throws is told `none` as the JSDoc says (`alone_fail_untold` plants the
  old bug, #2904). The dynamic call asks under the key `""` only: only `dynamic_joins` and
  `dynamic_kept` read its key. It does
  not say: `render_cache_clear`, the 500 entries (the bytes bind first), a region or props apart
  from the session (each its own key field), a call with no signal (Flights), a dynamic call that
  leaves, page.data and page facts as reads a key does not cover (the visitor's read stands for
  them), the `cache-control` the endpoint sends (not the cache's), or a deploy (the cache is the
  process's memory, so a new build starts empty).
- **PageLookup** (`designs/PageLookup.tla`, from the changelogs of #2372 and #2419, the JSDoc of
  `PAGE_LOOKUPS_AT_ONCE` and `PAGE_LOOKUP_WRITE_OFF_MS`, and the words of
  `outside_page_lookups_stuck` and `outside_page_lookup_written_off`): renders outside their page
  that look it up, the places their page loads hold, a request that ends, a lookup's deadline, a
  load that ends (Kit's data request and ogygia's handle answering it both over), and a given-up
  load written off. It says the loads that run and are not written off are at most the cap
  (`AtMostMax`: a given-up load keeps its place) and are exactly the places held
  (`PlacesAreLoads`), a lookup waits only while no place is free (`WaitsOnlyWhenFull`), with every
  place held by a given-up load a new lookup misses at once and starts no load (`MissesAtOnce`) and
  none waits in line, the give-up that leaves every place stuck letting the whole line go missed in
  that step (`NoneWaitsStuck`, #3197), a
  lookup that gives up aborts its data request and only one that gave up does, never one answered
  or whose load failed (`GivenUpAborts`, `OnlyGivenUpAborts`), every lookup that waits settles and every given-up load's place comes back,
  each under fairness on the timers alone, so a page load that never ends holds neither
  (`Settles`, `PlaceComesBack`). It does not count time (the 5 s deadline and the 60 s write-off
  are one step each, the write-off taken only once its lookup gave up), the answer's data, the
  miss lines' window, or a data request ogygia's handle never answers (its place goes back once
  Kit's fetch settles: one that ends). Its rig asks each lookup at a time set apart in the order its
  walk's deadlines come, so one clock fires them in any order the design picks (above).
- **Vary** (`designs/Vary.tla`, from the core docs' request model page (`18-core`), the flags
  docs' caching page, and the JSDoc of `ReadSet.vary` and `VaryOwner` in
  `packages/core/src/plugin/reads.ts` and `vary.ts`): the app makes its handle, listing a cookie, a
  header and a query parameter or not, with one flags owner or two that claim its prefix; requests
  come with an `og-a` whose entry is one arm or the other, and a URL with the listed parameter or
  none; a render reads the cookie, the header, the flag, a flag every decider of which says
  `request: false` (carried `same`), a value no owner recomputes, or its URL;
  and the page store warms a request from an owner's `inputs`. It says a vary is keyed exactly when
  it was noted with a value and its owner recomputes it (`NotedWithValue`), a handle that serves has
  one owner per vary (`OwnerUnique`), an unlisted cookie or header is per-visitor
  (`UnlistedStaysPerVisitor`), a carrier is given only for a recomputable vary
  (`CarrierOnlyWhenRecomputable`) and tells two requests apart exactly when the vary's values differ
  (`CarrierExact`), a warm request recomputes to the value it was built for (`InputsRoundTrip`), and
  the resource holds the listed query and notes no vary for it (`ResourceIncludesListedQuery`), and a
  vary carried `same` was worked out without reading the request (`SameReadsNoRequest`). 2892
  states, eight planted bugs; `today` is empty. It does not say: the read set's nesting, a second
  value for one vary in one set (`<vary> twice`), `changesAt` (Verdict's), an entry's revisions
  (StoredAssignment's), `vary.inert` and the credential gate, `persist` (CookieCarry's) or `viewed`
  (View's).
- **Verdict** (`designs/Verdict.tla`, from the core docs' caching page and the JSDoc of `VERDICT`
  in `packages/core/src/server/verdict.ts`): one answer leaves through `owned()`, set up as it is
  made: what it read (persisted state, nothing, a per-visitor vary alone, a vary the same for every
  request alone, or a keyed vary whose edge source is a cookie, a header or none), a listed query parameter and whether `og-key` names that
  resource, what `og-key` says of the keyed vary (nothing, its value and source hash on a proved
  connection, another value, another hash, or its value and hash unproved), the page store's grant
  (none, a grant, refused), the app's own `cache-control` (none, a `max-age`, `public` with one, or `private` with one),
  whether the proving edge reads a header of its own, its response (mutable, immutable, or a 304),
  and whether a keyed vary's `changesAt` comes soon. It says core alone writes `cache-control`
  (`OneWriter`), nothing after the verdict widens it (`NoWiden`), a keyed answer is public only with
  the edge's whole proof (`HandshakeCovers`, `CarrierMatchesRequest`, `QueryResourceProved`,
  `KeyedPrivateByDefault`), a public keyed copy is never fresh in a browser and varies on `og-key`
  alone (`PublicKeyedNotBrowserFresh`, `PublicKeyedVariesOnProof`, `PublicNoVaryCookie`), no
  lifetime passes the earliest `changesAt` (`NoServePastChange`), a private keyed answer's `Vary`
  names what was read and keeps the app's `max-age` only for cookie and query sources (a same
  vary beside them keeps it too)
  (`VaryNamesWhatWasRead`, `AppMaxAgeKept`), persisted state is `private, no-store`
  (`PersonalPrivate`), immutable headers are rebuilt (`ImmutableRebuilt`), an answer that read a
  per-visitor vary is `private, max-age=0` with or without a page store, and `private, no-store`
  when a page store saw it and the app set nothing (`PerVisitorNeverPublic`),
  a page store's grant of an answer that read only a vary the same for every request is shared
  (`SameVaryShared`), and an app that opted into nothing keeps its headers (`UnchangedWithoutOptIn`).
  19872 states, 27 planted bugs; `today`
  is empty. It does not say: a second keyed vary (each is classified alone, the strictest wins), the
  RFC 9213 fields and `surrogate-control`, the `og-vary` header, the grant's tags, a keyed read after
  public headers left (`keyed_after_public_headers`), or an answer made outside `owned()` (the rule
  `rule_answer_not_owned`).
- **View** (`designs/View.tla`, from the core docs' views page, the flags docs' exposures page, the
  postrender docs' log ingestion page, and the JSDoc of `VIEW` and `views.ingest` in
  `packages/core/src/server/view.ts`): a visitor's request reaches the edge (a crawler's or not, a
  page with, where the target sends `og-rid`, one hole the edge includes, which renders or falls
  back, the edge's key logged right, wrong or not at all) and is a hit or a miss origin serves; or
  it reaches origin directly with an `og-rid` of its own choosing; the CDN drops a page or hole
  record while another of the invocation's stays, or delivers an invocation's records together, and
  the receiver hands what is left to the ingest. It says a delivered edge hit is exposed once,
  with only the values origin recomputed (`EdgeHitExposed`), a crawler is never exposed
  (`BotNotExposed`), each part of a request has one exposure id and no two share one
  (`EdgeAndOriginOnce`), and no request reaches the ingest (`IngestOnlyFromLogs`). 22166 states, ten
  planted bugs; `today` is empty. It does not say: the VIEW table's other inputs (each proved by
  `view.test.ts`), `stale`, a record cut to fit, the ingest's window of ids, a deploy that changed
  the tree, more than one hole, the exposures' own batching, or an invocation whose every record
  was lost (nothing delivered names it, so no receiver can count it: the gap check estimates that
  loss from misses, a stated limit). Until its rig fed real log lines through the receiver, the
  design let both of a request's records be lost and counted a loss for a target with no includes
  that had no hole to lose: neither is a delivery the receiver can see.
- **VaryTree** (`designs/VaryTree.tla`, from the JSDoc of `packages/core/src/server/vary-store.ts`,
  `vary-commit.ts` and `vary.ts`, and the core docs' vary store page): one resource of one store,
  reading one vary `f` with two values, walked by requests of one process while the app evicts it
  from that process or a second one sharing the backend. A request walks the root and its value's
  leaf, passes the cap, then joins the key's flight, opens it, or renders alone (a final miss, a
  joiner released at a streamed opener's headers); a ticket's commit checks its fence, plans every
  put whole, issues them, waits, and checks the fence again, evicting again when a put may have
  landed; an evict marks, bumps the fence, drops the flights, evicts the backend and calls
  `evicted`, in that order. It runs in nine modes (join, fail, timeout, lag, nocas, evict, shared,
  time, share), each a backend and the moves it shows. It says no request is served another value's
  leaf or another resource's, and a joiner waits only on a flight of its own walk
  (`NeverWrongLeaf`, `LeafOwnsResource`, `JoinsItsWalk`), a render replaces only a leaf written
  before it began, under lag too, and a stream that closes whole after an expiry replaces the
  expired leaf (`Once`, `OnceUnderLag`, `ExpiredReplaced`), overlapping writes stay within the cap
  (`WritesBounded`), a commit evicts again only when a put of its own may have landed
  (`NoCascade`), nothing from before an evict is served or kept (`NoGraftAfterClear`), a commit
  issues no backend call once its task ended (`CommitFenced`), a joiner let go by an evict opens a
  ticket that reads the new mark (`LetGoFresh`), a flight answers only after its puts
  (`SettledAfterPuts`), a streamed leaf is keyed on every read (`StreamedLeafHasAllReads`), no
  joiner waits past its opener's headers and the running count is the renders running, within the
  cap (`NoJoinerWaits`, `RendersBounded`), a cut render is never kept (`CutNeverKept`), every
  unproved commit is said (`UnprovedSaid`), no copy is served past its read plus ttl
  (`WithinTtl`), once nothing is out a leaf a request stored is what the store holds (`Stored`),
  and a request that misses, renders and stores is followed by hits (`EventuallyHits`). 82502 states, 37 planted
  bugs; `today` is empty. A commit writes the root's node again when the valid one would end before
  the leaf it writes (the PageFresh rig found a leaf that outlived its node and could not be reached).
  Its rig is described under [Rigs](#rigs-the-code-walked-along-a-design).
  It does not say: more than one vary or resource, tags past the edge's, the backend's own TTL
  sweep, or the page store's stream tee (StreamedStore's).

## The compiler's designs

- **DevServers** (`designs/DevServers.tla`, from INVARIANTS.md DEV-SERVERS and the JSDoc of
  `packages/compiler/src/dev-bridge.ts`): one root's `ogygia()` plugins, each with its session
  (`config` to `configured`, `configResolved` to `resolved` with a new compiler), the dev servers
  each opens and closes, the server modules loaded for a server (open or closed), the requests that
  read them through their bridge, and a deleted island entry heard on a server. It says a load for
  an open server writes its own key (`OwnKey`) and one for a closed server the newest open server of
  its plugin, or none (`LateKey`, at three servers, so the newest is told from the oldest), a bridge
  is there exactly while its server is open (`BridgeWhileOpen`), a module whose server closed reads
  nothing (`ClosedReadsNothing`), a read answers its own plugin's compiler (`NeverAnother`), the one
  its session holds as it reads (`HoldsNow`), a read while its plugin's session holds no compiler
  (between a `config` run again and its `configResolved`) is refused with `plugin_session_order`, as
  the session's JSDoc says, never answered from the compiler held before (`RefusedUnresolved`; #2795
  asks whether it should be), and a deleted entry's full reload reaches every open server of its
  plugin and none other (`ReachesEveryOpen`). It owes nothing: every step is Vite's or a request's.
  Its builds are counted for the root, not per plugin: one plugin built twice and two built once
  each are both in reach, at about a quarter of the states. It does not say: a hook with no
  environment, the route watch's second reads and their replays (timers), or the moved modules and
  closure marks a transform drops (the same drop as a deleted entry's reload).

## The server router's designs

- **CookieCarry** (`designs/CookieCarry.tla`, from the JSDoc of
  `packages/core/src/server/cookie-carry.ts` and the router's changelog of #2362): one request to
  `/p.html`, whose cookies are recorded from the time `ogygia.handle()` sees it, and the answers a
  route table served from the hook sends through the carry. The app writes cookies, each its own
  step: with `cookies.set`, or through `event.fetch` to a sub-request whose answer sets one, an
  answer the app gave in process (`served`) or one anyone else gave; a cookie's path is `/`,
  `/p.html`, or left to resolve against the request (`''`, or no `Path` on a sub-request at
  `/p.html/sub`), which is `/p.html` again, and a cookie at `/` is for the request's host alone or
  for `example.com`. An answer leaves. It says the first answer carries each cookie the request
  wrote before it exactly once, by domain, name and resolved path, and none it did not
  (`EachOnce`), with its last write's value (`LastWins`), only writes of the request's own made
  before it (`OwnOnly`), and one line for the data file of each whose path ends in `.html`
  (`HtmlTwin`); a later answer carries none (`FirstCarries`); and a write of the request's own after
  the first answer is refused with `cookie_after_answer`, and none before it (`RefusedAfter`). It
  owes nothing: every step is the app's. The rig found the code dropping a cookie copied from a
  sub-request the app answered after the answer left, without a word (`late_subrequest_dropped`,
  #2802, fixed by #2803). It does not say: a domain on a cookie at any other path (a domain is keyed
  apart from the path, so one form shows it), what a line serializes past its name, path and value (Kit's own `serialize`), a fall-through to Kit's `resolve` (Kit sends the cookies
  then), or the dev check of cookies set before the handle (`cookie_set_before_handle`).

## The SPA router's designs

- **Navigation** (`designs/Navigation.tla`, from `flows/navigation.md` and the JSDoc of
  `packages/core/src/runtime/router.ts`): the router's navigations, over the `navigation` machine
  read from its generated module. The visitor clicks a link (one on the address in flight joins it;
  one on the address bar's page refreshes it in place; one on the page on screen while a Back's load
  is out calls the load off and writes the page's address), clicks one a guard cancels, or steps
  Back or Forward (onto the page on screen: what is in flight is called off). A claim fetches its
  page; the answer is a page, built and waiting for its swap (the view transition's update
  callback), or anything else, given to the browser, which keeps this page on screen (a download, a
  204). A newer claim leaves the visit: its fetch is aborted, and a swap it already waited for still
  runs, later, its commit refused. It says only the navigation in flight changes the screen
  (`OnlyNewest`), once none is in flight the address bar names the page on screen and the router's
  entry of it is the browser's (`UnderItsAddress`), a click on the address in flight joins it
  (`Joins`), a cancelled click changes nothing, neither the navigation in flight nor the page, the
  address or the history (`AsIfNever`), a refresh adds no entry (`InPlace`),
  and every navigation ends (`Settles`). It does not say: the navigation code's first download (two
  clicks while it loads: `router-claim-superseded.test.ts`), a swap with no view transition (the
  same commit with no wait before it), entries the app writes and hash links (#2436, #2444), a Back
  or Forward whose answer is not the router's page (the browser loads it whole), a guard that
  cancels a Back or Forward, a navigation started in an after hook, the scroll a Back or Forward
  holds (#2470, `SCROLL_HOLD_MS`: a timer), form continuity (#2389), the soft refresh (#2399), or a
  page's stylesheets and seeds (#2416). Nor the address after a hand-off that left it off the page
  on screen: a click given to the browser while a Back's load is out leaves the address bar on the
  Back's entry when the browser keeps the page (a download), and the docs promise nothing there
  (`given`), until a step puts the page on screen back on the browser's entry (a swap, a click on
  that page, a Back or Forward onto it).
- **History** (`designs/History.tla`, from the core changelog's notes on the router's history and
  the JSDoc of `RouterHistory`'s `current` in `packages/core/src/runtime/router.ts`): the router's
  entries of the visitor's history, with entries the app writes itself and fragment links. The
  visitor clicks a link (to another page, or to the address bar's page, a refresh in place), a link
  to a fragment no element has (the router writes the entry) or one an element has (the browser
  writes it and fires `popstate`), or steps Back or Forward; the app writes over its entry with
  `history.replaceState`. The router knows an entry again by the browser's key, marks it when it
  meets it, and on a Back or Forward keeps the page on screen only when the address and the page are
  the ones the entry may show. It says the page on screen after a Back or Forward is the one its
  entry showed or the one its address names (`ShowsItsAddress`), a marked entry is the router's
  `current` (`OnItsEntry`), and the app's state on an entry survives the router (`KeepsAppState`).
  `address_compare` (#2444, fixed: the router now keeps each entry's page apart from its address)
  is the bug it was written for. It does not say: a guard that cancels a Back or Forward
  (`router-history-guard.test.ts`) and the router's step back that follows, the router's place
  machine (HistoryPlace says those), an entry the app pushes, an
  entry of another document, a hand-off, a Back or Forward of more than one entry, a fragment link
  the address bar already has, addresses that differ only by their query, or the app's
  `replaceState` over an entry the browser is on that is not the page's (between a Back and the
  router's step back): the design sets the page that entry shows to the one on screen, while the
  code cannot see the write and the entry keeps the page it had. The walks never see
  the write `adopt` makes of the entry's address
  ([#2880](https://github.com/ogygiajs/ogygia/issues/2880)). The design's `landed = "own"` (a Back
  or Forward onto the page's own entry) is reached only by the `pop_keeps_entry` plant: the code
  never takes it, so no walk of the code takes that branch (HistoryPlace walks the code's own
  shortcut there).
- **HistoryPlace** (`designs/HistoryPlace.tla`, from the JSDoc of `RouterHistory`'s place, `landed`,
  `refuse` and `leave` in `packages/core/src/runtime/router.ts`): where the browser is in the
  visitor's history against the page on screen, under a `beforeNavigate` guard that cancels every
  Back and Forward or lets each through (#2807). The visitor clicks a link or presses Back or
  Forward; the app pushes an entry of its own (with a state of its own, or with the state of the
  entry it is on copied into it, as `{ ...history.state }` does: the router's id goes with it, and
  the router takes both entries for one), writes its own state over the one the browser is on, or
  sets its guard. The browser keeps its steps in one line and takes them in turn; the router
  knows an entry by its id or, once the app wrote over it, by the browser's key, and after a
  refused step steps the browser back to the page's entry by its key
  (`navigation.traverseTo`), marked as its own (the `info` its `navigate` event carries). Its step
  is out until it lands, however late: a landing with the mark is the router's, wherever it lands,
  and one without it the visitor's; a step of its own that goes nowhere is done (its `finished`
  settles), and the router steps on from where the browser is. It says the router's own step is never judged and the guard is asked no more often than the
  visitor stepped (`AtMostOnce`: either breaks it, so a run that judges the router's step fails
  even when the counts come out even),
  a step onto the page's own entry leaves nothing (`MovesNowhere`), the router's place says where
  the browser is once no step is out (`KnowsWhere`), and once no step is out the browser is back on
  the page's entry, unless the browser no longer has it (`Returns`). Telling the router's step by
  where it lands breaks `AtMostOnce`: counted on the router's lines (`guesses_own_step`, as before
  [#2885](https://github.com/ogygiajs/ogygia/issues/2885)), or by the entry it goes to
  (`ends_on_landing`, #2885's first fix: a quick Forward onto that entry is taken for the step,
  and the step, landing late, is judged). The design holds at 7 and 8 steps too, where a guess
  that waits on through a landing on the page's own entry (#2885's second try) breaks it. It does
  not say: a step taken while a page loads (Navigation's races), a link or an app's entry while a
  step is out, a step of the router's the browser drops (WebKit, when the visitor steps right after
  it; the router stops waiting after its time: `router-history-own-step.test.ts`), an engine with
  no Navigation API (`router-history-guard.test.ts`), a refresh, a fragment link, an entry of another
  document, a hand-off, the page an entry shows (History's), or the address of the router's entry
  once the app copied its state into another: reading `current` on the copy moves the page's
  entry to the copy's address, and a later step onto the copy, once the app wrote over it, then
  keeps the page without asking the guard
  ([#2887](https://github.com/ogygiajs/ogygia/issues/2887)).
- **SoftRefresh** (`designs/SoftRefresh.tla`, from the JSDoc of `packages/core/src/runtime/soft-refresh.ts`
  and of `invalidate_all` in `router-nav.ts`, and the core changelog): the soft refresh
  (`invalidateAll`) beside a click navigation. The app calls `invalidateAll()`, and the visitor
  clicks a link to another page. A refresh fetches the page on screen and ends the one before it;
  its answer is an ogygia page it merges, a page it cannot merge (it reloads, unless the guard's
  mark says it reloaded that page moments ago, then it says `soft_refresh_failed`), or no page (it
  says `soft_refresh_failed`). The navigation's answer is a page the router builds, then commits
  (two steps: refreshes start, merge and reload between them), or a page it hands to the browser.
  The navigation's page going in ends every refresh still out or held. A hand-off ends every
  refresh held with `soft_refresh_failed` (`hand_off`: "the navigation is the browser's", so the
  page a held refresh waits for never comes), and a page a refresh out at the hand-off cannot merge
  ends that refresh with the same word (a reload would cancel the load), even once the browser kept
  the page (a download, a 204: the refresh cannot tell, and the page keeps its old data); a refresh out at the hand-off goes on (only a navigation's commit ends
  one), and one begun after the browser kept the page reloads as before any click. It
  says a refresh never cancels a navigation out, the router's or the browser's load of a page
  handed to it, by ending it or by a reload under it (`NeverCancels`), the head and data are of the page on screen (`OfPageOnScreen`), a refresh out
  fetches the page on screen (`FetchesOnScreen`), an answer merged is the newest refresh's
  (`NewestWins`), a refresh not ended ends merged, reloaded or with a word (`NeverQuiet`), a page
  reloads at most once (`ReloadsOnce`), and each caller's promise settles (`Settles`: a hand-off
  that left a held refresh waiting, `held_past_hand_off`, breaks it). The design leaves a page it
  cannot merge, while a navigation is out, to the navigation (`held`), as the code does: a reload
  under it, the router's navigation or the browser's, lost the visitor's click (`reload_under_nav`,
  [#2894](https://github.com/ogygiajs/ogygia/issues/2894)). It does not say: the ten
  seconds of the reload guard (every step is within them; the guard's one mark is the last page
  reloaded, so a third refresh could reload a page again after another page's reload, which two
  refreshes cannot reach), the reload's own load of the page, a refresh begun after a hand-off and
  before the browser loads its page or keeps the one on screen (the code reloads a page it cannot
  merge then, over that load), a click while a navigation is out, a Back or
  Forward, a click its guard cancels (the guard runs before the navigation is out), an error answer
  that is not ogygia's, devalue that fails to load, or the router-less page (`router: false`, the
  same `invalidate_all` with the address bar for the page on screen).
- **FormContinuity** (`designs/FormContinuity.tla`, from the JSDoc of `snapshot_forms` and
  `arm_form_restore` in `packages/core/src/runtime/form-continuity.ts` and the core changelog): form
  continuity across the SPA router's navigations. Each page has one island with one field, the same
  island on every page (the worst case: a field kept under one page could land in another's). The
  visitor types into a hydrated island's field or clears it, and clicks a link; the server's answer
  may redirect it. The page goes in in one step (the network's answer and the router's commit are
  the world's, so nothing owes them): the field left is saved under the page's path and query, or
  the page's saved field is dropped when the field holds what the server sent; the body is swapped;
  the restore is armed for the page it lands on, giving an island hydrated already its field at
  once and, when the page has one saved, opening the restore window for islands that wake later,
  until its timer closes it. The visitor may type before the island wakes, and a wake gives nothing
  to a field changed since the server sent it. It says a value given back on a page is the one the visitor left there
  last (`AsLeft`: two pages that differ by their query, a redirect, a field cleared, and typing
  while the next page loads each break it when planted), an island hydrated as its page goes in, or
  waking while the window is open, gets its field back, and one waking after gets nothing
  (`WhileOpen`), the window open is the page on screen's (`EndsWhenLeft`,
  [#235](https://github.com/ogygiajs/ogygia/issues/235)), the window closes (`Closes`), and a
  restore never writes over what the visitor typed (`KeepsNewer`,
  [#2898](https://github.com/ogygiajs/ogygia/issues/2898): an island woken in the window that gets
  the saved field over what was typed into it before it woke breaks it when planted). It does not say: which fields are kept (kinds, secrets and `autocomplete`, held
  by the form-continuity unit tests), which island and copy a field goes back to
  (`form-restore-region-identity.test.ts`), the input and change events a restore fires (app code),
  the twenty pages the store keeps, the morph that keeps an island live across the swap with its
  field, an island that says `ogygia:hydrated` again (a remount: the same check as a wake), a navigation handed to the browser, a click while a navigation is out, a soft
  refresh, or a Back or Forward (the same commit as a click).
- **PageSheets** (`designs/PageSheets.tla`, from the core and rewrite changelogs of #2416): a page's
  own sheets (`data-og-head`) across the SPA router's navigations. Each page lists one page sheet
  and one element whose shadow root names it. A deferred region may lift any page's sheet into the
  head, unowned, unless a copy is there. The visitor clicks a link to the other page, and the app
  may call the navigation off. The answer comes: the build waits for the page's restorer while it
  loads, and the browser takes the navigation when the restorer failed; while it waits, the
  restorer may land or fail, or the 3 s timer fires. The restorer keeps the incoming page's sheets
  in that page's own head and finds each element's sheet there; the commit adds the sheet unless a
  copy is in the head, and lets the sheet the page left owned go. It says a sheet the incoming page
  brought is in the head only once that page is on screen (`InOwnHead`), no sheet has two copies
  (`OneCopy`), the element on screen has its sheet (`Finds`), a navigation whose restorer did not
  come is a full page load (`FullLoad`), and the wait ends (`Ends`). Main keeps every promise: no
  bug found. It does not say: stylesheet links (preloaded inert before the swap), a sheet a region
  places through the runtime (`place_sheet`, owned by the page), the `:is()`-free selector itself
  (only an older engine tells it apart), a template and a style under one key, the view
  transition, or a Back or Forward.
- **ScrollHold** (`designs/ScrollHold.tla`, from the JSDoc of `hold_scroll` and `SCROLL_HOLD_MS` in
  `packages/core/src/runtime/router-nav.ts` and the router docs' page swaps): a Back or Forward's
  hold on where its page is. The page goes back to the saved place at once, as near as its height
  lets it, with anchoring off; each size change puts it back; once every island above the place
  woke, a frame and a timer of 0 end the hold, and so do the visitor's input, the visit ending, a
  scroll the hold did not make, and the `SCROLL_HOLD_MS` timer. It says each size change puts the
  page back (`PutBack`), the hold ends only on one of those (`EndsOnlyWhen`), anchoring is off
  exactly while it holds (`AnchoringOff`), it is gone once its visit is (`GoneWithVisit`), and it
  ends (`Ends`). It does not say: which islands count as above (`scroll-hold.test.ts`), the page's
  width or left scroll, a scrollbar dragged, or more than two page heights.

## The rewrite's designs

- **RewriteScan** (`designs/RewriteScan.tla`, from the rewrite docs, its changelog, and the JSDoc
  of `packages/rewrite/src/scan.ts` and `packages/core/src/open-elements.ts`): the scan of a
  streamed page, chunk by chunk. The page writes a piece at a time (a table, a cell in it, text
  straight in a table, which the browser moves out before it, a table's end, a matched element and
  its end, a comment and its end, a matched element written inside a comment) and sends what it
  wrote as a chunk; the scan reads each chunk as it is sent, keeps one with no match unread until a
  later chunk is read, carries an open comment into the next chunk it reads, and keeps the page's
  open elements, with a doubt on from a table whose text was moved out until that table closes. It
  says a matched element closed in its own chunk, outside every comment, that no doubt reaches is
  found (`Found`), one a doubt reaches (on as it opens, begun while it is open, on as it closes) is
  never found (`NeverSureAndWrong`), one a chunk boundary cuts is said split and only such a one
  (`SaidSplit`), one written inside a comment is never seen (`Hidden`), and a chunk said safe for a
  script ends outside every comment and matched element (`Safe`). It owes nothing: every step is
  the page's. Its rig drives the real `scan` in Node, as the pass drives it, one scan state per walk
  and one call per chunk, and compares after each chunk what the code found, refused and said split
  over the response, whether it read the chunk and holds an element open, and whether it called the
  chunk safe. What the scan keeps between chunks shows in what it says only once a later element
  closes, so beside it the rig reads every chunk at once in a second scan state and compares which
  open table its doubt is on and whether it carries a comment; a walk ends only with every chunk
  sent and no matched element open. Its walks, its forks and its walks told apart are about 60,000
  steps, 3 s in all, so the one test file runs them in the rewrite's `check` on every pull request,
  and that `check` reads the formal area (`packages/rewrite/turbo.json`). The model says nothing of
  a chunk cut inside a tag or a comment's text: the chunk-cut property test of #2816 cuts any
  html-fuzz page anywhere and holds the scan to what one chunk finds. It found a chunk that ends inside a tag handing the tag's start to the open elements as
  text (#2813, fixed by #2816), an element written in upper case never rendered (#2814, #2817), and
  a chunk that cuts two elements saying only one split (#2815, #2818). It does not say: a table
  straight in a table and the other steps the walk is unsure of for ever (#2396's differential
  tests and the browser oracle hold them), raw text, svg, math and templates, a match test that
  throws, hold and restore, or the page's own mark-like comments (#2481: the round-trip fuzz holds
  their bytes).

## The federation's designs

- **SignedHop** (`designs/SignedHop.tla`, from the federation docs' Keys and signing page, the
  machine README's one-use keys, and the federation changelog of #2358 and #2374): signed calls
  between apps and the replay memory that checks them, and a signed request to a peer. A caller
  signs calls by a key the receiver lists for its own audience, in step with the receiver's clock
  or ahead of it past the window; a call is delivered (or captured and sent again) with its token
  and its older headers, or with only one of them, as signed, its first signature changed, or a
  field the signature covers changed (the claims, the path or the method) with the signature
  kept; a call by a key the receiver does not list, or for another app, is delivered fresh; time
  passes a tick at a time; the app's request to a peer is answered with a document or a redirect.
  It says a delivery is accepted only when a listed key signed it for this app, unchanged, inside
  its window, a bad token never saved by the older headers (`Authentic`), a call is accepted at
  most once, in either form, its memory kept until the window of its signed time ends and no live
  call let go early (`OnceEach`), a good new call is refused for the memory exactly when as many
  calls as it holds are still inside their window, so a full memory forgets no live call and an
  expired one makes room (`RefusedWhenFull`), a call refused for a full memory has been said with
  `federation_replay_full` (`FullSaid`), a signed request reaches only its peer (`OnlyThePeer`)
  and a redirect fails it, while the peer's own answer is read (`RedirectFails`). It is checked at
  3 calls, 3 deliveries, a memory of 2 and 4 ticks (2·`Skew`+2, so a call signed ahead reaches the
  end of its memory): 135,169 states, about 2 minutes with its planted bugs. A foreign call and the
  request to a peer share nothing with the memory or the clock, so each is taken only first. It
  owes nothing: every step is a caller's, a delivery's, the clock's or the app's. Its rig walks the
  real code (above) and found no difference from main. It does not say yet: a delivery to another
  instance of the app with the same audience (the memory is per process, so there the window alone
  bounds a replay: audience binding stops only a replay at another app), the calm mark (90%) below
  which a taken call ends the warning's streak, the nonce's shape, claims that do not parse,
  several keys of one peer, an answer a replaced `fetch` brought back from elsewhere, and the thaw
  notice's own replay record.
- **PeerMount** (`designs/PeerMount.tla`, from the federation docs' Caching and failover, Mounting
  apps and Cross-app thaw pages and the JSDoc of `packages/federation/src/peer.ts`): one page of one
  peer, read by mounts (a plain mount's load, or a streamed mount that shows its placeholder first).
  A read is answered from the copy kept while its ttl has not run out, joins the call out (the
  store's one flight per key), or starts one; a call asks the first origin, then the next on no
  answer or a 5xx; the peer answers its page, its error page, a redirect, a 503, a 500 or nothing (a
  dropped connection, or silence past the timeout), and a document is of any version the peer had
  while the call was out; a readable answer's headers come first, then its body is read, and a body
  cut partway is no answer either and asks the next origin (or fails the call at the last); each
  answer the call does not read is let go (a design under `bodies_left` counts up to 4 left); a
  request may end while it waits, and the last one out cancels the call while its headers or its
  body are read; a copy's ttl runs out, and it is served no more; the peer deploys or publishes the
  page (a new version and a thaw notice, taken later, in any order or never; a copy of one may come
  again), and notices for other pages may come, as many as its changes; every notice is an evict by
  tags, which lets go every call the store has out, whatever page it names, and the reads waiting on
  it read again; a mounted POST clears the cache as it starts and ends, and may change the page, and
  goes to the first origin alone. It relies on a promise from the peer: every origin serves a version
  of the page at least as new as the one the peer had when the call started (`LandsDoc`'s
  `v >= flight.from`), so a second origin that lags behind the first is out of its scope. It says a
  read that finds a call out starts none (`SharesOneCall`), a read's call out has a request waiting
  on it (`CancelledWhenAllLeft`), only a good page is kept (`KeptIsGood`), a read that finds a copy
  within its ttl never waits (`CachedNeverWaits`), a copy past its ttl is never served (`ByAge`), a
  page a read is answered with is no older than the newest change the app had heard of
  (`NeverFromBefore`), a notice for another page leaves the copy kept, though it lets the call out
  go (`OtherTagsStay`), a copy of a notice taken drops nothing (`CopyAppliedOnce`), a call fails
  only after every origin (`FailsOver`), a POST goes to the first origin alone, whatever it answers
  (`PostToFirst`: a second origin may write a form twice), a call fails with the status of the last
  answer it had (`FailureStatus`), a call that failed is said once and one its request ended is not
  said (`SaidOnce`), a streamed read shows its placeholder while it waits (`PlaceholderFirst`), a
  mount shows what its read got as the docs say (`Shows`), no answer is left unread and not let go
  (`Released`), and every read ends (`Settles`). It is checked at 3 reads, 1 change of the peer, 1
  POST and 2 origins (136,541 states, about 80 s with its 24 planted bugs): at 2 changes it reached
  368,551 states before the vary store, and its liveness runs took minutes, so two notices taken out
  of order are not checked (the page still changes twice, by a change and a POST). Its rig found a
  read aborted at its second origin, after the first answered a 5xx, said as the peer's failure
  (`ended_said`, #2826, fixed by #2827). The cache served a copy past its ttl and refreshed it in the
  background until the peer documents moved to the app's vary store, which serves none: what was the
  design is now the planted `ttl_ignored`. It does not say: the cache's `max` (one page never fills
  it), several pages, the read that gives up after 16 let-gos (`federation_peer_read_dropped`:
  notices that let a call go without end, which is why the notices for other pages are bounded), a
  call out past its copy's ttl (a call starts only with no copy to serve), fragments that read
  varies (one walk, nothing per visitor), widgets (never cached), a body that is not the peer's JSON
  document, a POST the peer applied whose answer was lost, a notice that arrives while a call's
  answer is being kept, `mount.kit()`, the per-request claims (one key), and more than one process.
- **ThawNotices** (`designs/ThawNotices.tla`, from the federation docs' Cross-app thaw page
  (Delivery, Receiving), the JSDoc of `broadcast_thaw` and the outbox's README): a publish's notice
  to each of two peers, through the outbox of publish notices. Each peer's send goes on its own; a
  try is taken (the peer applies it, or answers a copy of one it applied as taken), refused (its
  store failed: a 503, nothing kept), never answered, or applied with its answer lost; a failed try
  waits and goes again while tries are left, and past the last the peer is given up. It says a
  publish sends to every peer at once (`EveryPeer`), a peer is tried up to 4 times (`TriedUpTo`), a
  peer given up is said with `federation_thaw_notice_failed` once (`GiveUpSaid`) and only such a
  peer (`SaidOnlyMissed`), a peer counted as taken applied it (`TookMeansApplied`), a peer applies
  a notice once (`AppliedOnce`) and keeps its id only once applied (`KeepsOnlyApplied`), the
  broadcast names exactly the peers given up (`MissedNamed`), every send ends (`Settles`) and the
  broadcast answers (`Answered`). It does not say: the waits' lengths and their jitter, and the
  policy's 30 s deadline (Policy's; the rig holds the waits and the 5 s a try waits), a put of a
  notice to a peer whose send of it is still out (Outbox's), the receiver's 10 minutes and 10 000
  ids, a notice passed on to the receiver's own peers (the hop chain and its cap of 4), a copy that
  arrives while its notice applies, the dedupe of a notice that two peers forward (the docs'
  triangle), a redirect or a signature refusal (a refusal here is only the store's 503 for a notice
  the peer has not applied, so a 401 or a redirect after a lost answer is not walked), and the outbox of deploy
  notices, which is the same outbox with its give-up said by the deploy thaw instead (DeployThaw).
- **DeployThaw** (`designs/DeployThaw.tla`, over the `federation_serve_deploy_thaw` machine read
  from its generated module, from the Cross-app thaw page's Deploys and the deploy check's JSDoc):
  an app that exposes something or nothing; a federation request starts the check, joins the one
  running, or does nothing; the store answers the build it saw last (the build before, this one, or
  none) and moves its record, or fails before it read its record, after it read it and before it
  wrote, or after its record moved; once a call of this instance's read the record and failed (the
  instance keeps what it first read), a newer build's instance moves the record to its own build,
  or the store loses it before it answered;
  each peer's send ends taken or given up; a round ends; the 30 s wait passes. It says only producers send (`OnlyProducers`), a notice goes out only once the
  store said another build (`NewBuild`), the store answers once (`AskedOnce`), every round carries
  one id (`SameId`), each round goes to every peer first and then only to those that missed the
  round before (`SentTo`), at most 10 rounds (`RoundsCapped`), the warning names the peers that
  missed the last of them (`Named`), a check is done for good only when the store held no other
  build at the deploy, every peer took the notice, or the warning was said (`NeverLost`, #198;
  #2853, fixed by #2854, for a store that failed after its record moved), a check tried again
  starts only once the wait passed (`AfterWait`), an instance never writes its build over a newer
  build's record (`KeepsNewer`: a call tried again writes only over the record it read, or over
  none; #2855, `writes_over_newer`), a check done for good left the record at its build or a newer
  one (`Moved`: a record the store lost is written again; `empty_kept`), and every check ends
  (`CheckEnds`). Its
  sizes are the code's own (`Rounds` 10, fixed by `DEPLOY_THAW_ROUNDS`), at 676 states. It does not
  say: `deploy: 'manual'`, other instances of the same build sharing the store (one instance asks
  it here; the docs' "one instance sends it" rests on the store moving its record, which is the store's), the
  outbox's own tries inside a send (ThawNotices), a newer build moving the record before this
  instance first read it (no instance can tell which of two builds is newer), a newer build moving
  the record between a call's read of it and its write (the store has no write that holds only if
  the record is still what was read; this gap is no instant: on every try that writes after a
  build before, first or again, it spans the whole evict of that build, at origin and every edge,
  which can take seconds), the store losing its record after it answered, the store losing a
  newer build's record (an older build's retry then writes over it; serving stays safe, but the
  next deploy skips dropping the newer build's pages), a request that is no federation request, how
  long past the 30 s the next request comes (one step: the wait passes), an app with no postrender
  (`fed_app()` null: the check ends done, as with no build remembered), and postrender keeping a
  failed deploy check for its own 30 s and sharing it with the page path, so a retry can hear that
  kept failure (here a retry after the wait always asks the store anew).
- **PeerProbe** (`designs/PeerProbe.tla`, from the JSDoc of `probePeer` and `PeerProbe` in
  `packages/federation/src/tools.ts`, and AGENTS.md): the probe's two GETs under one scope that
  holds its timer and a listener on the caller's signal. Each GET answers a status, drops, or hangs;
  a catalog answered 200 has its body read (a catalog, other JSON, not JSON, cut off partway, or it
  hangs); the time running out aborts what is out; the caller's signal may abort before the call,
  while it runs, or after. It says each GET is sent once, a redirect never followed (`AskedOnce`),
  `pages` reads the page endpoint's answer as the docs map it (`PagesRead`), a catalog is listed
  only from a 200 whose body is one (`CatalogRead`), nothing is out once the time is up
  (`InTime`), an abort before the answer rejects with its reason (`AbortRejects`) and nothing else
  rejects (`AnswersUnlessAborted`), a probe settled holds no timer, listener or GET
  (`Released`), and every probe ends (`Settles`). 253 states, 11 planted bugs. It found that a
  catalog body cut off partway rejects the whole probe with the connection's error (`cut_rejects`,
  #2872, fixed by #2876). It does not say: a `fetch` that throws anything but a dropped connection
  or an abort (a test's, `tools.test.ts`: the probe's end aborts every GET it started), an answer
  from another origin than the one asked, a timeout that is not a number, and the catalog's shape
  past "a catalog or not".
- **PeerEndpoint** (`designs/PeerEndpoint.tla`, from the federation docs' Remote regions (Nested
  server islands, Failures) and Caching and failover pages, the JSDoc of `PeerHandle.endpoint`, the
  request's owner and AGENTS.md): a hole of the shell's that forwards to one of a peer's own region
  endpoints (a server island or lake inside its fragment), over two origins. Each ask answers 200
  (its body read whole or cut off), 204, 403 expired (renewed once), 404, a redirect, 500 or nothing;
  the visitor may leave at any time. It says an origin is asked at most twice, twice only after it
  said the URL expired (`RenewedOnce`), the next origin is asked exactly when one gives no answer,
  answers 500 or above or is cut off (`FailsOver`), the hole answers the region's HTML for a 200
  read whole, 204 for a 204, and fails otherwise (`AnswersAsSaid`), nothing is out once the visitor
  left (`GoneWithRequest`), every answer not read is let go (`Released`), and every hole answers
  (`Settles`). 241 states, 7 planted bugs. It found two bugs on main: a body that fails after its
  headers (cut off, timed out, or the visitor left) throws out of the hole, so the next origin is
  never asked (`cut_throws`, #2872, the same class as the probe's, fixed by #2876), and the answers
  it does not read (a 500, the expired 403, another failing status) are never let go
  (`bodies_left`, #2873, fixed by #2877). It does not say: the hole's own capability (core's: RegionHole,
  PageRetry), a target off the peer's origins, the rewrite of the HTML read, and deferred page and
  widget holes, whose reads are PeerMount's.
- **Not modelled**, with why: a static widget's boundary card (`peer-unreachable.test.ts`) is a
  choice with no state or order (a failed widget read shows the card), so it belongs in a
  `decisions()` table, not a design. Shared state (`SharedState`) has no failure, timer or wait: its
  one lifecycle is a write's notice batched to the next microtask, and its one ordering race (a
  plain script that asks a name before any build created it) is ruled out by the docs ("call it
  after an island that uses the contract has loaded").

## The devtools' designs

- **DevtoolsDock** (`designs/DevtoolsDock.tla`, from the dock's docs, `13-devtools/01-dock`): the
  dock on the dev server and its Page tab. The page loads with the launcher's button up; once the
  page is idle the dev server loads the dock's code itself, unless a click asked first. A click
  before the code is in asks for it and for the dock to open as it comes; once the dock is in, a
  click opens or closes its window. The download lands (the dock mounts, open when it was asked for)
  or fails (the button comes back, and the next click asks again). The open window shows the Lens
  tab first; the visitor presses another. While it is open a refresh runs (owed), and the Page tab
  reads the page as it comes on screen and at each refresh. Meanwhile a finding comes, and the
  router swaps in another page. It says the dock opens as its code comes exactly when it was asked
  for (`OpensAsAsked`), a failed download leaves the launcher ready to ask again (`AsksAgain`), one
  refresh runs while the dock is open and none while it is closed (`OneLoop`), the Page tab is on
  screen once pressed (`Shown`), and the Page tab comes to show the page's findings since its last
  swap, of the page on screen (`Current`). 988 states, eight planted bugs. Main keeps every promise:
  no bug found. So no state of the dock's lifecycle leaves the Page tab blank for good, and #2892 (a
  WebKit run whose Page tab showed no findings or vitals for 55 s) is not one of these orders: the
  rig walks them all in WebKit too. It does not say: Alt+O and the close button (the same as a
  click), a press the dock's code lands under (`e2e/devtools.spec.ts`), a dock left open as the page
  loads, a build's lazy dock and its switch, an island's card (it replaces the tab until _back_), the
  other tabs, the styles and cache checks the Page tab runs as it opens, a dock with `csr = true` (its
  Page tab alone), a page with no beacon, an unmeasured page and a read of the page that throws (the
  tab says so: `devtools-page-tab-read.test.ts`; the beacon is always present in the rig), a real
  Svelte warning reaching the beacon (the rig hands it one), a failed download asking again under a
  fresh URL (`import_again`'s, mocked in the rig), and any timer of the dock's other than the 0.7 s
  refresh (`OneLoop` counts that one only).

## The flags' designs

- **FlagDecide** (`designs/FlagDecide.tla`, from the flags docs, `15-flags`: the decision order,
  reading, visitor identity, sources, overrides and experiments pages): one flag weighted over two
  variants, with a source and an override gate set, read by requests that come one after another. A
  request is primed by the plugin (its source asked, with the 1 s deadline), may be primed a second
  time, and is read before priming (a handle ahead of `ogygia.handle()`) or once a prime returned,
  with a visitor (one in each bucket, or nobody), an override (a variant, an undeclared one, one the
  gate refuses) and a carried claim. The source (app code) answers a variant, an undeclared one,
  throws or hangs; the deadline's timer (owed) fires while it is out, and an answer after it is
  dropped. It says a read gets the first answer of override, claim, source, native rule
  (`FirstAnswerWins`), never an undeclared variant (`DeclaredOnly`), the same visitor lands alike on
  a later request and nobody gets the control (`Sticky`, `NoIdNoSplit`), a request decides once,
  even across priming (`DecidesOnce`), asks its source once (`AskedOnce`), falls to the native rule
  past the deadline (`FallsBack`), and is primed even when the source never answers (`PrimeReturns`,
  by the timer alone), each failure is said once per failing streak (`OncePerStreak`),
  `flags_source_unprimed` is said once for the process, counted, from the first read before priming
  (`UnprimedSaid`), and every read marks the render per visitor while only the first records, sends
  one exposure and runs the gate (`Marked`, `Recorded`, `SentOnce`, `GatedOnce`). 7803 states,
  twenty-one planted bugs. Main breaks `UnprimedSaid`, in `today`: a read before priming that an override or a carried claim
  decides never says `flags_source_unprimed`, since the check sits in the source's tier
  (`unprimed_only_at_source`, #2910). Only the first request reads with an override or a claim (a
  later one adds nothing it does not) and only it is primed twice; a request starts once the one
  before it is done, and only what the docs carry across requests is kept of it. It does not say:
  layers and targeting functions (the native rule stands for both), `.value(c)`, more than one flag,
  a read while the source is asked (the plugin awaits it above every read), `decide()` called again,
  primes of two requests at once (so the failing streak across overlapping requests is not checked;
  the code's bug there is #2912), the source answering for a name no flag has (the code asks only
  for registered flags and keeps only those), the source running "whenever at least one flag is
  registered" (the design has one flag always, so `prime_flags`'s empty-registry branch is not
  walked), the exposure queue's batches and retries (Outbox), the render cache a read's mark keeps
  per visitor (RenderCache's `KeptOnlyNamed` and `OwnVariant`), a browser bundle, and an id from
  carried claims or the `og-vid` cookie.

## The image's designs

- **ImageBuildEnd** (`designs/ImageBuildEnd.tla`, from the JSDoc of
  `packages/image/src/vite/build-end.ts`, the image files docs, `20-image/07-files`, and the image
  changelog): the build end on one builder, two app builds that may overlap, and one edit under
  watch, on Kit 2 or Kit 3, watched or not (chosen as the run starts); Kit 2 allows one app build, so
  a second one opens on Kit 3 only. An app build opens and closes
  (this plugin's first and last `buildApp`); its server leg starts, is written and prerendered (on
  Kit 3 written first, the end owed until `close`; on Kit 2 prerendered first, the end run as it is
  written, and another plugin's `writeBundle` may fail between the two); the adapter publishes the
  leg's folder (on Kit 3 once `close` resolved, on Kit 2 however the write ended). An edit rebuilds
  the leg (`start()` runs an end still owed; a Kit 3 rebuild's end runs late, before its prerender,
  whose pages hold no mark), and a round may fail to compile. The end is app code; its return is
  owed. It says a build that publishes and did not fail ran its end first (`EndsBeforePublish`),
  only a failed build publishes a marked page (`ShipsNoMissing`), no publish holds a marked page
  another build or round prerendered (`NoLaterPublish`), no hook of one app build moves another's
  end (`NoHookEndsAnother`), the last hook settles as the end it ran (`FailsLastHook`), a rebuild
  never starts with an end owed, says each owed end that fails then, and goes on (`NoneOwedOnRebuild`,
  `OwedFailureSaid`, `RebuildGoesOn`), an end runs late exactly in a Kit 3 rebuild's write
  (`LateOnlyRebuild`) and then sees the names the app build's earlier ends gave (`NamesFound`), the
  first hook answers whether the build before still owed its end (`ToldShort`), and the end out
  returns (`EndReturns`). 1597 states, fourteen planted bugs. Main breaks two, in `today`, both
  filed: Kit's output is one folder for the builder, so the first of two overlapping builds
  publishes the second's marked pages (`shared_output`, #2241), and on Kit 2 another plugin's failed
  `writeBundle` keeps the end from running with nothing to remove the marked pages, which a later
  rebuild that fails to compile publishes again (`other_write_unheard`, #2249). Of #2249 only the
  later-rebuild (watch) half is shown: the planted bug removes marked pages under watch only, so
  without watch it changes nothing, and no property holds the issue's headline (two marked files
  from a build that exits 1, and a failed image that is not said). Both `today` bugs hold only
  through the rig's own Kit stand-in (its folder is one folder by construction, its `other` does
  nothing), so they are assumed from Kit's behavior, not held to the code: the real `BuildEnd`
  cannot change either outcome. It does not say: a bundle other than the leg (`leg()` null once the
  end is owned, a leg written to another folder), a leg written twice in one round, a hook of an app
  build while its own end runs (the lock), a leg that starts after a newer app build opened, the
  remote and card renames, `close` after a rebuild, the files themselves (`build-files.ts`), the
  transform caches that keep one encode per file (`flights.keyed` in `build-files.ts`'s `#makes` and
  in `settle.ts`, "All asks for one file share one encode" in `20-image/07-files`; the Flights model
  covers the primitive), Kit emptying the output folder when a build starts (#2241's other symptom,
  "Prerendering failed", so the design's `Prerender(1)` after `Open(2)` is a move Kit would have
  emptied) and the handoff in the environment.

## The content's designs

- **ContentCollection** (`designs/ContentCollection.tla`, from the collections docs,
  `10-content/01-collections`, and the content changelog): a collection over a live source, read
  over two visits to running, the dev server replacing it once between them (its module ran again,
  and the module kept it and read it again), with one change of the source, one drop or end of the
  live connection, and one failure of the source's init or of a read. A full read starts a visit: its
  start awaits the source's init (one for the collection, a failure never kept), subscribes while the
  visit is the collection's, and reads the source in full; a start that fails is started again by the
  next read. The visit then follows the connection: a change is read again in full, a drop is said
  and opened again after a wait (the visit's timer), reading in full again, and an end stops the
  following. Replacing the collection ends the visit, closes its connection and clears its timer.
  Init and each read are app code; their returns are owed, and so are the loop taking a pull's answer
  and the retry's wait. It says init runs once (`RunsOnce`), nothing failed is kept (`NeverKept`), a
  first read is subscribed first (`SubscribedFirst`), each drop and failed read again is said
  (`DropSaid`), an ended iterable stops the following (`EndStops`), a replaced collection holds no
  connection and no retry (`ClosesOnReplace`), the catalog never goes back to an older version
  (`NeverBack`), a collection that follows its source catches up with it (`CatchesUp`), and every
  read waiting on a load is answered (`ReadSettles`). 898 states, fourteen planted bugs. Main keeps
  every promise: a read of a visit the dev server ended writes the catalog only while no newer visit
  started, so the old read no longer puts back an older version than the source's (`stale_lands`,
  fixed in #2917), and a read that waited on the old visit's start waits on the newer one's. It does
  not say: a change read that fails (reported, and the change waits for the next one), changes by
  id, entries a schema refuses (the first read strict, a live one lenient), a `live()` that throws
  as it is called, readers joining a start in flight (Flights covers the primitive), relations,
  backlinks and the graph, `get(id)` on a collection with no graph, a source with no `live()`, the
  backoff's waits, a collection replaced again after it was read again (a module's run ends only the
  collections it built), and the content plugin's file watcher (`packages/content/src/vite/hmr.ts`),
  which here is the module running again.

## Postrender's designs

- **StoredPage** (`designs/StoredPage.tla`): one stored page of postrender, kept by core's vary
  store, asked for by two GETs (each with its value of the one vary, `f`) while an editor clears
  it once, over a store that answers each call in two steps (it lands, then its answer comes
  back), so calls land and answer in any order, because the store contract promises no order. A
  GET walks the store: the root, then, with a node there, its value's leaf. A copy is served
  unless a ticket of the page is retracting (committing, its stamp moved, until its evicts end)
  when the leaf's read is sent or when the walk answers; a miss joins the flight of its walk or
  opens it with a ticket stamped with the fence. A render that ends checks the fence; fresh, the
  commit reads the root and puts the node (if none was there, or it ends before the new leaf) and
  its leaf (`ifOlderThan`: only a leaf written before the ticket was made is replaced), checks the fence again once the puts
  answer, and, moved, evicts the page again when a put may have written and then a second time,
  whole. A clear bumps the fence and drops the page's flights (their joiners walk again), then
  evicts. It says a GET that came after a clear answered never gets the page from before it
  (`NotBefore`), once nothing is out no page from before the last clear is kept (`NotKept`),
  nothing waits on a render a clear ended (`LetGo`), one render of each version and value is out
  at a time (`Once`), the render after a clear, once it stored, is what the store keeps once
  nothing is out (`Stored`), a joiner is served only its own value's copy (`JoinOwnVariant`), and
  every request is answered (`Answered`). 7620 states, ten planted bugs. `today` is empty. Two
  were main's until fixed: a hit was held against a take-back only when the store answered the
  get (`retract_checked_late`, #2920), and a new render's put went while an evict of its page was
  out (`put_during_evict`, #2921). Its rig drew three things in: the leaf's read is sent as the
  walk's root read lands, so the retracting check at send is taken then; the node is put when the
  commit's read found none or one that ends before the new leaf would (one written before the
  ticket was made), decided at the render's end; and `ifOlderThan` compares when the leaf was
  written with when the ticket was made, not versions. It does not say: a second
  process (VaryTree), refusals (a personal read, a non-200, streamed promises), the build label
  and the TTL, hosts, clears by prefix or source (each drops this page's flights as a path does),
  the edges' purges, the deploy check (DeployThaw), the store failing, a commit's timeout, HEAD
  requests, 304s and stitched pages.
- **PageFresh** (`designs/PageFresh.tla`, from the postrender docs' freshness pages and the JSDoc
  of `packages/postrender/src/fresh.ts`): one page of one variant, stored by two origin processes
  that share a backend holding the region's refresh lease, and one edge that ages its copy from
  `read` (Cloudflare's, whose refreshes are marked) or from its own put. Visitors' requests come to
  the edge as time passes in whole ticks (one that origin must render while its process's refresh
  runs joins that refresh, the vary store's flight); renders succeed, fail or answer 404; the content changes
  once, and origin evicts and purges the edge then and again `maxFillMs` later. It says no tier
  serves the page fresh past `read + ttl`, and every tier serves it fresh until then
  (`TtlBoundAcrossTiers`, `EdgeServesFreshUntilTtl`), nothing from before the change is served
  once the second purge went (`NotBefore`), one refresh runs per region (`OneRefresh`), none writes
  after an evict (`NoRefreshAfterClear`), nothing is served past `changesAt` (`CappedByChange`),
  stale-if-error serves only after a failed render and needs no stale-while-revalidate
  (`SieOnlyAfterFailure`, `SieWithoutSwr`), a page that answered 404 never comes back stale
  (`GoneNeverStale`), and only an edge whose refreshes are marked is granted
  stale-while-revalidate (`SwrOnlyMarked`). 7620 states, fourteen planted bugs; `today` is empty.
  It does not say: the refresh queue, a backend without the lease, the lease's own expiry, a
  refresh whose inputs cannot be rebuilt, the backend's lag (EdgeWalk's), a render slower than its
  ttl, validators and 304s, the leaf's `failed` mark, clock skew between tiers, or more than one
  variant.
- **TagIndex** (`designs/TagIndex.tla`, from the postrender docs' clear by source, stores and
  custom backend pages, and AGENTS.md): the tag index of one stored page that reads no keyed vary,
  asked for by GETs one after another while an editor publishes data sources (clears by source,
  each an evict by one tag), over core's vary store and the backends' indexes. A read of the page
  is refused while a ticket takes a write of it back. A miss renders the page reading one source
  (which one may change between renders) at its version then. A clear makes a new version of its
  source, moves every ticket's fence, drops the flights, and sends one take of its tag: each page
  filed under it whose stored copy read the source is deleted, then the set; it answers once the
  take answers. A ticket whose fence moved, or that ends while a clear or an evict again of the
  page is out, writes nothing. Any other puts its page in two parts, as the Workers KV store does
  (the index keys under its source and its resource's id, then the page); a put never takes the
  page out of an earlier render's sets. A put answers, fails (before it landed, between its parts,
  or after), or, its page refused, says nothing was written. A ticket whose fence moved or whose
  put failed evicts its resource again, and a second time once every put settled; until then the
  page's reads are refused. StoredPage is one page against clears by path, with GETs at once; this
  design is what the tag index adds: which sources a page is filed under, a put that fails part
  way, and two clears of sources at once. It says a GET that came after a clear by source answered
  is never answered with the page from before it (`NotBefore`), once nothing is out the store
  keeps no page that read a source a clear has since replaced (`NotKept`), a stored page is filed
  under the source it read (`Filed`), a take deletes only pages whose stored render read its
  source (`OnlyItsPages`), every GET is answered (`Answered`) and every clear answers (`Settles`).
  14841 states, ten planted bugs. `today` is empty. `no_retract_check` (a read served while a
  ticket takes its write back) is new with the vary store. Three were main's until fixed: a failed
  put of a stale render kept its page (`failed_put_kept`,
  [#3083](https://github.com/ogygiajs/ogygia/issues/3083)), the Workers KV store wrote the page
  before its index keys (`page_before_tags`, [#3084](https://github.com/ogygiajs/ogygia/issues/3084)),
  and the Valkey and Upstash take deleted every page in its tag's set while a put never takes a
  page out of an earlier render's sets, so a clear of a source the stored page no longer read
  cleared it (`take_ignores_copy`, the docs' "exactly",
  [#3086](https://github.com/ogygiajs/ogygia/issues/3086); the take now deletes a page only while
  its stored copy carries the tag; the Workers KV store keeps an earlier render's index keys until
  they expire, as its page says).
  `old_tags_kept` is gone: with the copy saying what it read, the take's check is the one
  `take_ignores_copy` breaks. It does not say: GETs at once (StoredPage), clears by path or prefix,
  keyed varies (VaryTree), a render that reads two sources, the tags every page carries (the
  build's: DeployThaw), the edges' purges, expiry, a take or an evict again that fails (said, and
  its pages stay until their ttl), a backend shared by processes and a commit's timeout (VaryTree),
  the Workers KV store's take (a list of its tag's keys, then a delete per page) and its eventual
  reads, Valkey's one-script put, and the memory backends (their index is rewritten on every put,
  in one step).

## Decisions

Most of the build is choices, not lifecycles: a function of a few finite inputs, with no state, no
order and no race. A TLA+ model of one adds nothing a table does not say, so these are proved the
cheaper way: every combination listed as a `decisions()` table (`@ogygia/machine`) whose `decide`
runs the real code, `check()`ed against rules written from the docs, and each rule given a planted
bug (another `decide` that gets it wrong the way the code could) that it must catch.

| Choice                                            | Test                                                  | Rows | Rules | Planted |
| ------------------------------------------------- | ----------------------------------------------------- | ---- | ----- | ------- |
| The dialect a macro reads a script in (#2485)     | `packages/compiler/test/formal-decisions.test.ts`     | 180  | 2     | 4       |
| Which Kit copy bare Kit imports go to (#2439)     | `packages/compiler/test/formal-decisions.test.ts`     | 10   | 1     | 3       |
| A function prop on an island refused (#2380)      | `packages/compiler/test/formal-decisions.test.ts`     | 216  | 2     | 5       |
| Router CSS of a lazy page, in every order (#2443) | `packages/core/test/formal-router-css-orders.test.ts` | 32   | 2     | 3       |
| A failed page request's stages (#2362, #2419)     | `packages/router/test/formal-decisions.test.ts`       | 160  | 7     | 7       |
| A late part's error card (#2362)                  | `packages/router/test/formal-decisions.test.ts`       | 7    | 2     | 4       |
| A render's end closes all (#2413, #2438)          | `packages/rewrite/test/formal-decisions.test.ts`      | 174  | 3     | 6       |

The stages table's rows are a page inside two layouts, on a GET or a POST, with the stage that
throws (none, the table-wide load, either layout's load, the page's load, or the action) and how
(`error()` or `redirect()`), under every set of error pages (the root's, each layout's); each row
is a real request to a real `routes()` table, whose loads count their runs and whose error pages
print their owner, the layouts around them, status, message and data. The rules are the router's
errors and loads docs, each computed from the row alone. The card table's rows are what a streamed
page's late part throws: the router's `error()` (with a plain message, or one holding HTML, which
the card shows as text), Kit's own `error()`, an ogygia failure with a code, a plain `Error` with
a `code` (shown no more than any other), a plain `Error`, or a string.

The router CSS table's rows are orders: the registry giving its key lookup, two pages loading and
each rendering once it loaded and the registry ran, every interleaving, with and without a key
lookup. Not tabled yet: Kit's public env as the browser reads it (`kit_env` and the `env` need's
wait, #2370: they load Kit's `env.js`, so their rows need a browser; the browser tests
KIT-PUBLIC-ENV names hold them), and the
`barrels()` tombstone (#2620: one row, held by `packages/barrels/test/vite-entry.test.ts`).

## What the models do not say yet

Fairness is weak fairness on each `OwedBy(o)`, and nothing else: an owed step that stays enabled is
taken. A promise that needs strong fairness (a step enabled now and then, never for good, is
taken: a cache entry evicted under contention, a lock contended by owners that come and go) cannot
be stated yet, so no design here says it; the run refuses `SF_` anywhere in a design or a module
it reads, as it does `WF_` (it builds fairness itself). Strong fairness as a run-owned rule was
denied: this limit is superseded as models port to `anumana`.

Promises in `packages/machine/README.md` (or a primitive's JSDoc) with no property and no planted
bug yet, tracked in #2375:

- **Queue:** a `stale` that throws is reported, and the other waiting jobs still go stale; a
  start that pushes, cancels or releases in the plain line (QueueRules walks it in the line with
  more rules). Of the line with more rules (QueueRules), against the page's downloads' options: a
  `priority` or a `holds` that throws (the design's rule that throws is a `ready`; all three end
  the drain the same way in the code); a budget of more than 0 ms and a drain without `defer`; a
  `yield` that calls `resume` before it throws, or calls it at once; two windows, or a job in two;
  priorities beyond two values; deadlines, a cancel outside a start and no `max` (the plain line's
  deadlines are Queue's, and Queue has no rule that throws). That a pushed job's deadline still
  holds when its push's drain meets a rule that throws (#2930, fixed by reading, not by a design).
  A recheck is walked only after a rule threw: one where nothing a pass reads changed starts
  nothing, and an app that rechecks for ever keeps a resume to come for ever.
- **Outbox:** a try the deadline aborts that the receiver still applies (nothing is promised of
  it: the put is `false`, and a second copy of it is dropped). A later put of an id whose send is
  done, the wait between tries, and `waitUntil` are OutboxRetries'.
- **OutboxRetries:** a wait that would end past the deadline gives up at once, before the deadline
  comes (`under_policy`'s, walked by Policy; `test/outbox.test.ts`); jitter, and more than one wait
  (at 2 tries there is one); the retry budget (`under_policy` never asks one, so an outbox's sends
  spend none); a `waitUntil` that throws, an `id` that throws or names nothing, and a `giveUp` that
  throws (each is one call with no step after it: `test/outbox.test.ts`); the default `giveUp`'s
  `machine_outbox_gave_up` (the rig's `giveUp` is its own). An outbox has no close, no abort and no
  flush: a send ends only applied or given up, so there is no `STALE` to walk. Nothing is kept
  across a restart: a send still out when the process ends is lost, and `waitUntil` is the only
  promise about the instance's life. What a try's answer does (its reply lost, the receiver's
  dedupe) is Outbox's, so OutboxRetries' tries are applied or not.
- **Mailbox:** a handler that loops on `turn.wait` for ever while the others still get their
  turns (`turn.wait` "ends the turn ... then queues for a turn again", so the box serves the rest
  meanwhile). The models bound each handler to `MaxWaits` waits, so every handler's work ends, and
  cannot say this. Mailbox orders the turns of three handlers with one wait out each; MailboxWaits
  takes the waits apart at two handlers: two waits out at once (the second from outside the turn,
  one in all), a rejection heard in the turn, a handler that fails after it began (an unhandled
  rejection for a post, the ask's rejection for an ask), one whose code ends while a wait is out,
  and a box whose owner had already closed. Neither walks: three handlers with two waits out each
  (over a million states, so `resume_cuts_line` is told apart by Mailbox's rig alone); `box.wait`
  from outside any turn (the code takes the same branch as a wait of a handler that ended); work
  that gives `STALE` (Whole's); the stack depth of a long run of sync handlers (#342: a step of the
  design is the whole drain, and `mailbox.test.ts` holds the flat stack); the order across the
  boxes of several owners (nothing is promised: each owner's box is its own); and the close as one
  of a scope's cleanups among others (Scope's). The rigs do not tell a design's `settled` apart
  from `waiting`: the code settles a wait's work and hands it back in one run of microtasks, so the
  rig's `settles` step does nothing and reads `settled` as `waiting`. Code that settled the work
  but never handed the wait back is seen only on the next step, `taken_back`.
- **Flights:** a retry policy's jitter (the waits between tries are the standard ones, with
  none); a try the deadline aborted whose work lands later; a listener of `onRaise` that throws
  (reported, and the join goes on). A flight's priority is two values (0 and 1), enough to raise
  and to lower once. FlightsRoom and FlightsWorld walk one caller and the app's revalidations (a
  fresh get nobody waits on) in the room, two callers in the world; neither walks a caller that
  leaves, a flight that fails, a weight below 0 or not a number, a `touches` that throws, a world
  with no `touches` (where any move drops everything: the whole world's move is walked), the
  world's `KEYS_KEPT` folding (World's), the app's own `drop`, or `[Symbol.dispose]`. A keep is
  one length for every answer, so time passing puts every kept answer past its time at once. The
  deadline's timer firing with a try out and tries left (`under_policy`, policy.ts) is not walked
  (the rig fails that try by the clock instead); a weight of 0 (an answer `flights.ts` keeps) is not
  in FlightsRoom; `backoff: 0` is not modelled.
- **Scope:** what a scope holds besides cleanups, and a listener on its signal, are ScopeHolds';
  a cleanup given to a closed scope that throws (to the caller of `defer`); more than two children
  of one scope; a child opened from a cleanup of a closing scope (the shared closed scope,
  `child()` of a closed one; `test/scope.test.ts`). The rig runs at 2 cleanups (at 3 its
  plan takes about 2 minutes to draw). Code whose `close()` of a scope still closing runs the
  close again differs from the design only with a third cleanup left after it, so nothing catches
  it today: closing a scope whose close is running is walked, but the real code is never run at 3
  cleanups. A parent that resumes from a child and must wait again: the code keeps only what the
  parent caught before and the child hands its own errors to its caller, while the design saves the
  child's errors into the parent; both reach the app's close with the same errors, so no check
  tells them apart.
- **ScopeHolds:** observers and disposables (a cleanup each, so Scope's order is theirs); an async
  disposal, and whether its failure is reported or thrown to `await using` (it settles after the
  close returns, so it is no step of the close's; `test/scope.test.ts`); `every`, `'frame'` and
  `'idle'` (held and let go as a `timeout` is); a timer that fires and a `once` listener that
  hears (each lets go of itself: no release of the close's, and `test/scope.test.ts` shows a
  long-lived scope holds none); a non-capture DOM listener (`test/scope.test.ts`); a throw in the
  listener on the signal (the platform's, never the close's); children (Scope's). One scope, so a
  close made in app code inside a close finds it closed: how closes nest is Scope's. Its order
  between what a scope holds and its cleanups (listeners and timers first, in the order they came,
  then the cleanups) is the code's, walked by the rig, and no promise: the docs say "then the rest".
- **Federation:** everything but signed calls, the replay memory, a signed request's redirect, a
  peer's page reads as mounts make them, a publish's thaw notices, the deploy thaw, the peer probe
  and the holes that forward to a peer's region endpoints (the list ends "The federation's
  designs", above).
- **Stage:** A build that throws or returns before it first
  awaits; an owner closed before the stage is made; a discard or undo step that does more than
  return or throw (closes the owner, commits, gives another step); a `commit()` refused where the
  last one was refused too (a step that changes nothing, so the graph leaves it out); the owner
  closed between the build landing and `ready`'s handler (one step in the design); "the commit is
  one synchronous step" (the design takes no step of the build's inside the app's commit, so nothing
  checks it); that the stage's life leaves its owner once it ended; the app's code where the stage's
  own signal aborts as the stage ends (its discard, or the close of its life once committed): the
  window is walked only for the owner's close, so a discard step given there (run at once) or a
  `commit()` made there (refused) is not. Code that refuses a commit it should take is seen only by
  the rig, not by a property.
- **World:** watchers (`watch_world`, which flights uses: each move heard, the world holding its
  owner weakly); a `world()` made without keys (the same class, asked with no keys, is walked);
  keys handed as anything but an array; the real `KEYS_KEPT` of 4096 (the design remembers 2 of 4
  keys, so one bump can fold two, and the rig walks each key as 2048 real ones).
- **Cache:** weights other than 1 (`weigh`, so a value heavier than `max`, and a set refused for
  room after values past their age went: at a weight of 1 one value past its age always makes the
  room, so a set refused because only pinned values could make room for it lets nothing go); a `keep` of 0 or made by a function; a `get` of a value past its age
  (which lets every value past its age go: a `peek` of one is walked); the one-a-second rule of
  the age timer; `[Symbol.dispose]`; and a refused `max`. The same value set again with an age
  ("it stays, its age starting over") is not walked: Cache sets only new values, and CacheNotices
  has no ages. Cache's values are pinned by key, not
  by value. What goes and the notices are two designs, so no design has a notice that throws
  while a value is past its age.
- **Registry:** whether a walk of the registry's own iterator gives an entry added while it walks
  (the code does: it walks a `Map`; the docs do not say); `size` is compared, not promised.
  Definer calls (`defineRun`, `defining`) are not modelled. That each entry is its own child scope
  of its owner, so a removal that runs early leaves nothing behind in the owner, is not modelled:
  the rigs compare what the registry holds, never what the owner holds.
- **Policy:** a backoff that doubles, jitter and a retry budget (the design's waits are a list
  with no jitter); a deadline of `Infinity`; work that throws as it is called; a `signal` already
  aborted when it is called (it answers STALE and makes no try).
