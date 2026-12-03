---
'@ogygia/router': patch
---

A table served from the hook (`sequence(ogygia.handle(), router.handle)`) now sends the cookies the request set, as Kit's own answers do: `c.cookies.set()` and `delete()` from a load or an action (a sign-in cookie before a redirect included), the visitor id `anonymousVisitor()` mints, which now sticks across requests, a cookie a hook between `ogygia.handle()` and the table sets (an auth hook's refreshed session, the devtools switch's), and a cookie Kit copies from a `c.fetch()` sub-request the app answered; a cookie on a path ending in `.html` goes to its data file too.
