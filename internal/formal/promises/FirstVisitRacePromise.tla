---- MODULE FirstVisitRacePromise ----
\* What a browser's first requests owe it when they race, from the flags docs' identity page
\* (`15-flags`) and the JSDoc of core's `browserId` and flags' `persist`, with no mechanism. Each
\* request of a browser with no cookies yet mints and decides on its own; the browser keeps the
\* last cookie line it receives.
EXTENDS Prelude

\* "Each response is consistent: the variants it rendered are the ones its `og-a` entries and
\* `og-vid` say." What a response rendered is what its cookies, as the browser will hold them after
\* it, decide.
ResponseConsistent(rendered, cookies_say) == rendered = {cookies_say}

\* "Once a response has been received, every later request decides from its cookies and agrees
\* with them." A request sent after the browser heard a response mints nothing and renders what
\* its cookies say.
ConvergesAfterOne(minted, rendered, cookies_say) == ~minted /\ rendered = {cookies_say}

\* "That's harmless when your adapter gives one visitor the same answer every time, for example by
\* hashing their id." A request of the same `og-vid` sent after the browser received a response
\* renders that response's arm of the flag.
KeepsArm(shown, rendered) == rendered = shown
====
