---
'@ogygia/core': patch
---

An island whose file breaks mid-download after the tab comes back online now asks for it again and wakes, and one whose file's import failed asks once more, then also says `chunk_reload_needed` when it gives up.
