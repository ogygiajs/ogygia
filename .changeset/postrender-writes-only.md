---
'@ogygia/postrender': patch
---

Only a write that succeeded clears its page: a remote `command` or `form` call no longer clears the page it was called from, and a form action that returned `fail()` leaves its page stored.
