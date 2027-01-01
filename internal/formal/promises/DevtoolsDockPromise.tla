---- MODULE DevtoolsDockPromise ----
\* What the devtools dock owes the visitor who opens it, from the dock's docs
\* (apps/docs/src/content/docs/13-devtools/01-dock), with no mechanism.
EXTENDS Prelude

\* 00-overview, of Alt+O: "If the dock code hasn't loaded yet, it loads it and opens." and of the
\* launcher: "Once the dock's code has loaded (shortly after load on the dev server ... the launcher
\* tucks into the bottom edge". As the dock's code comes in, the dock opens exactly when the visitor
\* asked for it while the code was not in: the dev server's own load leaves it closed.
OpensAsAsked(asked, opened) == opened = asked

\* 00-overview, of `devtools_dock_load_failed`: "The launcher resets to *og devtools*, and the next
\* click or *Alt+O* retries with a fresh URL." A load that failed leaves the launcher as it was,
\* ready to ask again. The design checks the button comes back and asks again; that the new ask is
\* under a fresh URL is `import_again`'s (the rig mocks it), not checked here.
AsksAgain(failed, ready) == failed => ready

\* 00-overview: "While open, the active tab refreshes roughly every 0.7 seconds." and, on what the
\* dock costs the page: "While the dock is closed, nothing runs on an interval". One refresh runs
\* while the dock is open, none while it is closed. Only the dock's 0.7 s refresh is counted: another
\* timer the dock might start while closed is not.
OneLoop(loops, open) == loops <= IF open THEN 1 ELSE 0

\* 02-page-load: "Open the dock, click *Page*, and read from top to bottom". The Page tab, pressed
\* in the open dock, is on screen.
Shown(pressed, shows) == pressed => shows

\* 00-overview: "While open, the active tab refreshes" and 02-page-load: "After the ... transitions
\* to a new page, the Page tab updates to reflect that destination". The Page tab on screen comes to
\* show what the page measured so far, of the page now on screen.
Current(on, shows, now) == on => shows = now
====
