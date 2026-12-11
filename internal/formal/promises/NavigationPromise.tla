---- MODULE NavigationPromise ----
\* What the SPA router owes a visitor who clicks links and steps Back and Forward, from
\* internal/notes/flows/navigation.md and the JSDoc of packages/core/src/runtime/router.ts, with no
\* mechanism.
EXTENDS Prelude

\* navigation.md, its guiding rule: "The newest navigation wins, and only it may change the
\* screen. A page the visitor no longer asked for never lands." A step that changes the page on
\* screen puts in the page of the navigation in flight, and no other.
OnlyNewest(changed, newest) == changed => newest

\* navigation.md 4.4: "The next page never swaps in under the old page's address." The router's
\* entry of the page on screen is "at the address bar's address while the browser is on it", and a
\* Back to the page on screen "must cancel that load, or it lands under this page's address". With
\* no navigation in flight, the address bar names the page on screen, and the router's entry of it
\* is the one the browser is on.
UnderItsAddress(address, shown, same_entry) == address = shown /\ same_entry

\* router.ts: a click joins a navigation the router already has, "Its own in flight to the click's
\* address (a double click". A click on the address in flight leaves that navigation as it is.
Joins(kept) == kept

\* navigation.md 4.7: "A click whose beforeNavigate cancels never claims, so it does not take over:
\* the navigation in flight finishes as if the click never happened." The navigation in flight is
\* kept, and so are the page on screen, the address and the visitor's history.
AsIfNever(kept, stays) == kept /\ stays

\* router.ts, of a click on a link to the page one is on: "re-render in place". It adds no entry
\* to the visitor's history.
InPlace(entries_before, entries_after) == entries_after = entries_before

\* navigation.md: "a navigation that leaves the router (a hand-off) ends its visit, so nothing waits
\* on it". AGENTS.md: "A wait never hangs." A navigation in flight ends.
Settles(in_flight) == ~in_flight
====
