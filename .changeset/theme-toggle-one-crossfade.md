---
'@ogygia/content': patch
---

`ThemeToggle`'s theme switch is one cross-fade of the whole page: the sidebar and its active-row marker no longer keep their own view-transition layers during it, so a scrolled sidebar's rows no longer ghost over its sticky top row.
