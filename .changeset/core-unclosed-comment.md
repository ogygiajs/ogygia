---
'@ogygia/core': patch
'@ogygia/devtools': patch
---

A `<!--` (or a bogus comment such as `<!x` or `<?x`) that the markup never closes is read as a comment that runs to the end, as the browser reads it, instead of as text: search text and comment-free copies no longer keep what sits inside it.
