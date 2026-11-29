---
'@ogygia/image': patch
---

When a build cannot make an image, the prerendered pages that still hold the build's mark host are now removed from the build output, so no adapter publishes them: before, SvelteKit 2 ran the adapter on them although the build failed, and a SvelteKit 3 watch rebuild could publish one later if its page was no longer prerendered.
