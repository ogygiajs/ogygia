---- MODULE FormContinuityPromise ----
\* What form continuity owes the visitor across the SPA router's navigations, from the JSDoc of
\* packages/core/src/runtime/form-continuity.ts and the core changelog, with no mechanism.
EXTENDS Prelude

\* CHANGELOG (#1338): "A form value kept across a navigation goes back into the island it was typed
\* in". CHANGELOG (#2389): "so `/search?q=a` and `/search?q=b` no longer share fields, and a
\* navigation that redirects restores the fields of the page it lands on". `snapshot_forms`:
\* "Snapshot changed island fields in `root` under `page`" and "Call BEFORE the body is swapped
\* out". A value given back to a field on a page is the one the field held when the visitor last
\* left that page.
AsLeft(given, left_there) == given = left_there

\* `arm_form_restore`: "Restores already-hydrated islands immediately" and hooks the others "for
\* those still waking, until the page is left or its restore window closes". An island hydrated as
\* its page goes in, or waking while its page's window is open, is given back its page's field
\* when the page has one and the visitor has not changed the field since; an island that wakes once
\* the window closed is given nothing.
WhileOpen(hydrated, due, given) == hydrated => (given <=> due)

\* `snapshot_forms` keeps only a field "changed" from what the server sent: a value the visitor typed
\* is theirs. A value is given back only to a field that holds what the server sent, never over
\* newer input (#2898).
KeepsNewer(given, before) == given => before = 0

\* CHANGELOG (#253): "A page's form restore window ends when the visitor goes on". A window open is
\* the window of the page on screen.
EndsWhenLeft(open, of, on_screen) == open => of = on_screen

\* `arm_form_restore`: "its restore window closes". A window opened closes.
Open(open) == open
Shut(open) == ~open
====
