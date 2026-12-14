---- MODULE DevtoolsDockPromise ----
\* What the devtools dock owes the visitor who opens it, from the dock's docs
\* (apps/docs/src/content/docs/13-devtools/01-dock), with no mechanism.
EXTENDS Prelude

\* 00-overview, of Alt+O: "Before the dock's code is in, it loads the code and opens." and of the
\* launcher: "Once the dock's code is in (on the dev server, shortly after the page loads ... the
\* launcher peeks up from the bottom edge". As the dock's code comes in, the dock opens exactly when
\* the visitor asked for it while the code was not in: the dev server's own load leaves it closed.
OpensAsAsked(asked, opened) == opened = asked

\* 00-overview, of `devtools_dock_load_failed`: "The launcher goes back to *og devtools*, and the
\* next click or Alt+O asks again under a fresh URL." A load that failed leaves the launcher as it
\* was, ready to ask again.
AsksAgain(failed, ready) == failed => ready

\* 00-overview: "While it's open, the visible tab refreshes about every 0.7 seconds." and, on what
\* the dock costs the page: "With the dock closed, nothing of it runs in a loop". One refresh runs
\* while the dock is open, none while it is closed.
OneLoop(loops, open) == loops <= IF open THEN 1 ELSE 0

\* 02-page-load: "Open the dock, press *Page*, and read it top to bottom". The Page tab, pressed in
\* the open dock, is on screen.
Shown(pressed, shows) == pressed => shows

\* 00-overview: "While it's open, the visible tab refreshes" and 02-page-load: "After the ...
\* swaps in a new page, the tab reports on the new page". The Page tab on screen comes to show what
\* the page measured so far, of the page now on screen.
Current(on, shows, now) == on => shows = now
====
