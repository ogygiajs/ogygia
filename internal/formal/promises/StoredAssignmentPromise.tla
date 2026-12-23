---- MODULE StoredAssignmentPromise ----
\* What the stored assignments cookie (`og-a`) and the members catalog owe, from the flags docs
\* (`15-flags`) and the JSDoc of `readEntry` and `decidePure` (packages/flags/src/pure.ts), with no
\* mechanism. One signed cookie holds a visitor's recorded variants; an edge reads one entry of it,
\* origin alone writes it, and it drops no entry for a name the catalog lacks.
EXTENDS Prelude

\* "A cookie whose signature no listed secret verifies is ignored whole." A stored variant is used
\* only from a cookie a listed secret signed.
Signed(used, listed) == used => listed

\* "A stored entry decides only at its flag's revision; a new revision decides again." A stored
\* variant is used only at the revision it was recorded at.
RevisionOwn(used, same_revision) == used => same_revision

\* "`og-a` holds at most `maxEntries` entries; past it, the oldest stamp drops first." The cookie
\* never holds more entries than its bound.
Bounded(entries, most) == entries <= most

\* "An entry decided in this request is never dropped by the bound." The flag the request decided
\* is in the cookie it writes, with the variant it decided.
ActiveKept(present, same_variant) == present /\ same_variant

\* "Every listed secret verifies, so a cookie signed before a rotation still reads." A cookie a
\* listed secret signed, whose entry is at its revision, is read.
RotationReads(listed, fits, used) == listed /\ fits => used

\* "`readEntry` returns the variant origin reads from the same entry, and nothing else: never its
\* stamp." The edge's parse of an entry and origin's agree.
EntryParseIsRecompute(edge, origin) == edge = origin

\* "`decidePureSource` and `readEntrySource` are built from the same code as the functions and agree
\* with them on every input." The source-text form decides as the function does.
PureSourceIsPure(source, function) == source = function

\* "A pure decision is never recorded, because its stickiness comes from `og-vid`." No pure flag has an
\* entry in `og-a`.
PureUnrecorded(recorded) == ~recorded

\* "`catalog()` and `changes` still need the whole catalog. To know it from the first request, the
\* instance loads every module that declares flags before its first decision." No entry of a declared
\* name is dropped by cleanup.
CleanupIndependentOfLoadOrder(cleaned, declared) == cleaned \cap declared = {}

\* "no entry is dropped just because no flag declares its name: a running assignment would lose its
\* visitors." No entry of a name no module declares is dropped for being outside the catalog.
AssignmentKept(cleaned, undeclared) == cleaned \cap undeclared = {}

\* "`catalog()` awaited inside a declaring module's own evaluation throws
\* `flags_catalog_in_declaration`." A `catalog()` the members load reached waits for nothing.
CatalogThrowsInLoad(waits_in_load) == ~waits_in_load

\* "`catalog()` never hangs: a load that cannot finish settles at its bound and names the modules
\* still evaluating." A `catalog()` that waits is answered or throws.
Settled(waiting) == ~waiting
====
