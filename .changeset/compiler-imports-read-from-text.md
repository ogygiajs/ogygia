---
'@ogygia/compiler': patch
---

A module that does not parse, whose imports ogygia then reads from its text, is now said with `imports_read_from_text`, once per file in a session, in dev and in `OGYGIA_RULES=1` builds.
