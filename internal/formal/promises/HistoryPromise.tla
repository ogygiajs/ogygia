---- MODULE HistoryPromise ----
\* What the SPA router owes a visitor about the entries of their history, when the app writes
\* entries of its own and the page has fragment links, from packages/core/CHANGELOG.md and the JSDoc
\* of packages/core/src/runtime/router.ts, with no mechanism.
EXTENDS Prelude

\* CHANGELOG (#2026): a Back "no longer leaves the old page on screen under the new address: the
\* router loads the page the address names." CHANGELOG (#1525): "The router reads the address bar for
\* the page on screen, so a page script's own" `history.replaceState` "no longer leaves it remembering
\* the old address for a refresh, a fragment link or a back step." After a Back or Forward, the page
\* on screen is the one the entry showed (the page that went in there, or the one the app named
\* there), or the page at its address.
ShowsItsAddress(shown, entry_shows, at_address) == shown \in {entry_shows, at_address}

\* RouterHistory's `current`: "The entry of the page on screen, at the address bar's address while
\* the browser is on it". An entry that carries the router's mark is the page's own.
OnItsEntry(marked, same_entry) == marked => same_entry

\* CHANGELOG (#325): "The router keeps the app's own" `history.state` "on the entries it takes over
\* (... one replaced in place): its id goes beside that state instead of over it". The app's state
\* on an entry it wrote over stays. (The same line names the entry the router starts on and an app's
\* own `pushState` met on Back or Forward: the design has neither carry app state.)
KeepsAppState(lost) == ~lost
====
