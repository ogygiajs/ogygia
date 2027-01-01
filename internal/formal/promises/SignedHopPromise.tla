---- MODULE SignedHopPromise ----
\* What a signed call between federated apps owes the apps on both ends, from the federation docs'
\* Keys and signing page, the machine README's one-use keys and the federation changelog of #2358
\* and #2374, with no mechanism. A call is signed once by a caller and may be delivered many times
\* (sent, or captured and sent again); the receiver accepts or refuses each delivery.
EXTENDS Prelude

\* Keys and signing: "An unsigned request, an invalid signature, or a signature from an unlisted key
\* immediately receives a 401 before any routing, widget rendering, or thaw handling runs."
\* "Modifying any of those fields invalidates the signature." "Audience binding prevents a call
\* signed for one app from being replayed against another." "A signature is considered fresh within
\* ... on either side of the receiver's clock". "A receiver that understands the token verifies it
\* directly." A delivery is accepted only when a key the receiver lists signed it, for the receiver's
\* own audience, with nothing it signs changed (a bad token never saved by the older headers), and it
\* is fresh.
Authentic(listed, own, intact, fresh) == listed /\ own /\ intact /\ fresh

\* Keys and signing: "Within that window, your app records accepted signatures and rejects any
\* duplicate delivery with a 401." "Both formats share the same replay cache, so replaying a request
\* in either form is rejected". The changelog of #2358: "A captured signed federation call is refused
\* when sent again inside its window, however many calls came between". A call is accepted at most
\* once, in whichever form it comes.
OnceEach(accepted) == accepted <= 1

\* Keys and signing: "Once full, any new signed call gets a 401 and the server logs ... instead of
\* evicting an entry that could still be replayed." The machine README: "With `max` live keys held,
\* a new key is `'full'`: refused, while every live key stays." "A key whose time is up makes room."
\* A good call no delivery took yet is refused for the memory alone exactly when as many calls as it
\* holds are still inside their window.
RefusedWhenFull(refused_full, good_and_new, held, max) ==
    refused_full <=> (good_and_new /\ held >= max)

\* Keys and signing: "Once full, any new signed call gets a 401 and the server logs". A call refused
\* for a full memory has been said, by this delivery or by one before it while the memory stayed
\* full.
FullSaid(refused_full, told) == refused_full => told

\* The changelog of #2374: "Requests to a peer no longer follow redirects, so their signature and
\* the visitor's claims reach only the peer, and a redirect now fails the request." A signed
\* request reaches no one but the peer it was sent to.
OnlyThePeer(reached_other) == ~reached_other

\* The same line: "a redirect now fails the request". A request whose answer is a redirect fails,
\* and one whose answer is the peer's own is read.
RedirectFails(failed, redirect) == failed <=> redirect

\* The federation docs' identity page: "Carried claims are computed strictly from the incoming
\* request and that `vary` list. They do not depend on what the shell's own page happened to read
\* before calling the peer". The varies a hop's claims name are the declared ones that cross a hop,
\* and their values are the visitor's.
ClaimsAreDeclared(claimed, declared, own_values) == claimed = declared /\ own_values

\* The same page: "evaluating them to build the claims does not mark them as read on the shell's
\* page." The shell's reads after the claims are built are the reads before.
ClaimsUnobserved(before, after) == after = before
====
