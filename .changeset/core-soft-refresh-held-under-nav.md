---
'@ogygia/core': patch
---

A soft refresh whose answer cannot be merged no longer reloads the page while a click navigation is loading or handed to the browser: it waits for that navigation, so the visitor's click lands. If the browser takes that navigation over (and may keep the page, as for a download), the refresh says `soft_refresh_failed` instead of reloading.
