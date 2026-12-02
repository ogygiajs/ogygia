---
'@ogygia/content': patch
---

The markdown disk cache keys a page on each remark and rehype plugin's code and options, each Shiki transformer's, fence meta parser's and variant generator's code, the app's lockfile and its Vite and Svelte config files (read once per build). A swapped, reconfigured or upgraded plugin (or Shiki) renders the page again, instead of serving stale output until `cacheSalt` is bumped.
