---
'@ogygia/content': patch
---

The built-in `Sidebar` folds a group the outline marks `collapsed`: `collapsed: true` starts closed (open when it holds the current page), `collapsed: false` starts open. Before, `collapsed` was ignored. Such a group renders as `<details class="og-nav-fold">` inside its `li.og-nav-group`, and its label is a `<summary class="og-nav-label">` instead of a `<span>`: app CSS that styles a group's label or list should also match `.og-nav-fold > .og-nav-label` and `.og-nav-fold > .og-nav-list`. A group without `collapsed` renders as before.
