# The Passage — the Ref hub architecture

## What must NOT unify (guardrails)

Keep apart: signed capability refs vs data refs; classifier judges, never transports; errors belong to kinds, not the hub.

## No import-time side effects (LAW, user-mandated)

Kind registration is PULLED, never pushed: `register_*_kind()` is called inside the seam
functions that need it (idempotent — Map.has-cheap), NEVER at module scope. This is both the
user's requirement (side-effect-free modules) and structurally tree-shake-proof (a call inside
an executing function cannot be dropped). `__register_fn` also self-ensures the fn kind, so a
generated module's load is sufficient on any side.

## Hard-won laws (learned the expensive way on this branch)

1. **Never bare side-effect imports for kind registration.** The package marks JS side-effect-free,
   so bundlers TREE-SHAKE `import './x.js'` — the kind silently vanishes from client bundles and
   islands die with "no such kind is registered". Every seam calls `register_*_kind()` explicitly
   (a called import cannot be dropped). This bit twice: the client runtime bundle (e2e) and a test
   file's module graph.
2. **e2e assertions pin the wire format** (`portable-snippet.ts` asserts the devalue key) and the
   Keep collision-warn TEXT ("continuity id") — both are contract, not detail.
