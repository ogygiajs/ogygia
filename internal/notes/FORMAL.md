# Formal models

ogygia's primitives make promises: a wait never hangs, a cleanup runs once, a send is never
dropped. Tests check the orders we thought of. A model checker checks every order, at small sizes.
The models live in `internal/formal`. They are written in TLA+ and checked by
[everystate](https://www.npmjs.com/package/everystate), a TLA+ checker built to WebAssembly: no
Java, nothing to install past `pnpm install`.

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
