---- MODULE RegistryPromise ----
\* What a registry owes the entries and definitions it holds, from packages/machine/README.md and
\* the JSDoc of packages/machine/src/registry.ts, with no mechanism.
EXTENDS Prelude

\* "Holds `entry` while `owner` (a scope) is open; returns its removal." / "An entry leaves when its
\* owner ends, or when the removal `add` gave back runs." / "Adding or setting with an owner that
\* already ended is refused: nothing is held, and the removal is a no-op."
HeldWhileOpen(held, open, removed) == held = (open /\ ~removed)

\* "Iteration is in add order": each entry a walk gives was added after the one before it.
InAddOrder(before, next) == next > before

\* "An entry removed while the registry is walked is not walked after."
WalkSafe(held_now) == held_now

\* snapshot(): "The entries now, in add order, as one array kept until the next add or removal".
SnapshotNow(list, now) == list = now

\* The same line: "a walk of it is not cut short by a removal during the walk".
NotCutShort(seen, list) == seen = list

\* The same line: "a walk with nothing changed since the last copies nothing".
CopiesNothing(changed, same) == ~changed => same

\* `registry.keyed().set(key, value, owner)`: "Holds `value` under `key` while `owner` is open,
\* replacing what the key held." / "An owner's end takes only what it holds: a key set again by
\* another owner stays." `newest` is the newest set of the key that was not refused, and `live`
\* whether its owner is open and its removal has not run: the key holds it then, and else nothing.
KeyHolds(holds, newest, live) == holds = IF live THEN newest ELSE 0

\* "The definitions, in the order they were last set."
LastSetOrder(order, by_set) == order = by_set
====
