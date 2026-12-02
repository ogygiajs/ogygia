---
'ogygia': minor
---

ogygia now needs Svelte 5.59.0 or newer (it was 5.56.8): every supported Svelte sets up its DOM operations and reports a failed `await` with no boundary the same way, and ogygia is tested on Svelte 5.60.0.
