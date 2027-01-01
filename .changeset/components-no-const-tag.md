---
'@ogygia/content': patch
'@ogygia/devtools': patch
'@ogygia/image': patch
'@ogygia/router': patch
---

The components these packages ship (content's `<Frame>`, `<Img>`, the router's layout chain, and the devtools dock and profiler UI) hold no `{@const}` tag, so an app on Svelte 5.63 or later gets no `const_tag_deprecated` warning from them.
