# Boundary corpus — context & store patterns from a real production migration target

## Traps to keep honored (learned from the census)

1. Reunify ids must be identity-based (WeakMap per instance), never path-based — one object
   under two keys must stay one instance (C4/C20).
2. Secrets ride plain values; only policy catches them (C16).
3. `decode` may run in the browser — a factory that side-effects at creation must not re-fire
   per island (C17): the live-map memo is what prevents it.
4. `derived` has no seed; silent freezing is the one auto-wire behavior that would corrupt
   apps quietly (C10) — always warn.
5. Module singletons were already a cross-request hazard before islands (C19) — surface,
   don't hide.
