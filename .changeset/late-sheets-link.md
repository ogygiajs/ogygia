---
'@ogygia/core': patch
'@ogygia/federation': patch
---

Under a strict `style-src`, a region sheet that arrives after the page's policy went out (a deferred region's answer, a router answer, a late region on a streamed page, a federated fragment) now applies: it comes as a `<link>` to its built file instead of an inline `<style>` the policy cannot allow. A page's policy also carries at most 4 KB of inlined sheets' hashes; sheets past that are linked.
