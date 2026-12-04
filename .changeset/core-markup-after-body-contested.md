---
'@ogygia/core': patch
---

The tag walk marks text or a comment after `</body>` or `</html>` as unsure while elements are still open, since browsers move it elsewhere; the rewrite then stops instead of writing a mark there.
