---- MODULE FirstVisitRacePromise ----
\* What a browser's first requests owe it when they race, from the flags docs' identity page
\* (`15-flags`) and the JSDoc of core's `browserId` and flags' `persist`, with no mechanism. Each
\* request of a browser with no cookies yet mints and decides on its own; the browser keeps the
\* last cookie line it receives.
EXTENDS Prelude

\* "Every individual response is internally consistent (the variants rendered match its `og-vid` and
\* `og-a` cookies)." What a response rendered is what its cookies, as the browser will hold them
\* after it, decide.
ResponseConsistent(rendered, cookies_say) == rendered = {cookies_say}

\* "once a response settles, all future requests carry those cookies and agree." A request sent after
\* the browser heard a response mints nothing and renders what its cookies say.
ConvergesAfterOne(minted, rendered, cookies_say) == ~minted /\ rendered = {cookies_say}

\* "This is harmless as long as your adapter is deterministic for a given visitor (for example,
\* hashing their id)." A request of the same `og-vid` sent after the browser received a response
\* renders that response's arm of the flag.
KeepsArm(shown, rendered) == rendered = shown
====
