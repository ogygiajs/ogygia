---- MODULE PageSheetsPromise ----
\* What the SPA router owes a page's own sheets (its page sheets, `data-og-head`) across a
\* navigation, from the core and rewrite changelogs (#2416), with no mechanism.
EXTENDS Prelude

\* rewrite CHANGELOG (#2416): "Restoring an incoming router page keeps its page sheets in that page's
\* own head until the swap, so they no longer style the current page early or stay behind when the
\* navigation is cancelled." A copy in the page's head that an incoming page brought is there only
\* once that page is the page on screen.
InOwnHead(brought, swapped) == brought => swapped

\* core CHANGELOG (#2416): "A router navigation no longer adds a second copy of a page sheet a
\* deferred region already put in the head." The page's head holds at most one copy of a page sheet.
OneCopy(copies) == copies <= 1

\* rewrite CHANGELOG (#2416): "The inlined restorer finds a page sheet with a plain selector list". An
\* element of a page the router swapped in, whose root names its page's sheet, has that sheet.
Finds(styled) == styled

\* core CHANGELOG (#2416): "A router navigation whose page restorer takes over 3 seconds, or fails to
\* load, now becomes a full page load rather than hanging." A navigation whose restorer did not come
\* is given to the browser, and its wait for the restorer ends.
FullLoad(without_restorer, given) == without_restorer => given
Waiting(waits) == waits
Settled(waits) == ~waits
====
