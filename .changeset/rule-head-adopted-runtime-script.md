---
'@ogygia/core': patch
---

In dev and rules builds, `rule_head_adopted` now also reports a runtime script that came into the head after the first document, so a page that ends up with two runtime scripts is caught instead of passing quietly.
