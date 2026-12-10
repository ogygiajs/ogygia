# The config surface — one grammar, sovereign subsystems

## v3 in one sentence

Every subsystem = **defaults + a sovereign `presets` dictionary**, and every use site opts in the
same way — `preset: '<name>'`, a literal, resolved in **its own subsystem's** dictionary. Content's
use site is the **collection definition** (loader macro for files, `content()` for a CMS), not the
file tree.

## Why this shape is the watertight one

The v1 pooled namespace needed runtime seals for cross-subsystem leaks (an island naming an image
preset, router config inside a preset, cross-kind name collisions). Sovereign dictionaries make
those states **unrepresentable**: a `regions.presets` entry is typed as island attrs and nothing
else; a `content.presets` entry as content vocabulary; `router` has no presets slot at all. Types
do the sealing; the runtime keeps only the genuinely dynamic seals:

| leak                                                           | seal                                                                                                                                                |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| use site names an unknown preset                               | build-voice error listing that subsystem's preset names                                                                                             |
| unknown key in any bag                                         | config-load error — each subsystem's vocabulary is closed (typed AND runtime-checked; types don't protect dynamic configs)                          |
| dynamic preset name (`preset: someVar`)                        | error — literal only, the standing macro-argument law                                                                                               |
| one file globbed by two collections carrying different presets | NOT an error — each gets its own module variant (`?og_preset=`), by construction (v3.1)                                                             |
| a loader-macro glob matches zero files                         | loud warning (the folder() brace-glob dev bug is the precedent: silence ships broken)                                                               |
| empty preset                                                   | config-load error (a bundle with nothing is a mistake)                                                                                              |
| legacy spellings                                               | rename map with pointed errors, never silent aliasing                                                                                               |
| config in a second home                                        | not representable — `handle()` stays value-free and must behave identically with or without plugin config (svelte-check path guarantees this today) |

Resolution: depth-2 replace (subsystem key → setting key; inner bags replace whole, no deep concat
of transformer arrays): inline option → preset → subsystem default → built-in.

Determinism: each artifact's **resolved** bag hashes into its build-cache key (`settle_key`
recipe) — a preset edit invalidates exactly the files, imports, calls, and collections that name
it.
