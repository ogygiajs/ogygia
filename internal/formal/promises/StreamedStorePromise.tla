---- MODULE StreamedStorePromise ----
\* What the page store owes a streamed page's later visitors, from the postrender docs on streamed
\* pages, with no mechanism. A streamed page's first answer goes out as it renders; its settled
\* bytes may be kept, and served whole to the requests after it. What the flights and the writes
\* under it owe is the vary store's (VaryTreePromise).
EXTENDS Prelude

\* "Only a stream that closed whole is kept": a stored copy is of a stream whose every part
\* settled and whose tail went out, with no error card.
SettledWhole(partial) == ~partial

\* "The first streamed response is never granted to upstream caches": a streamed answer's headers
\* left before its reads ended, so it is never public at any edge.
FirstNeverGranted(granted) == ~granted

\* "Once the stream closes cleanly, the assembled copy is stored, keyed on every vary read during
\* the render, including those read by late-resolving parts."
HasAllReads(missing) == ~missing
====
