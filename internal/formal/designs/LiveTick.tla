---- MODULE LiveTick ----
\* A live region's ticks (packages/core/src/runtime/live-program.ts: apply_live,
\* morph_live, live_hydrate; the region element's applyLive, #live_put_back and #teardown in
\* runtime/core.ts), over the frame store that holds each address's newest answer
\* (runtime/frame-store.ts: write, subscribe, peek).
\*
\* One region element shows a held value, `<Region of={x}>`. The app hands it ticks: a static value
\* at an address with a data version (as transport decodes one: written to the store first, its
\* order kept with it), a static value with no address, and an interactive value (an island,
\* whose code the network lands later). An answer at an address lands from elsewhere (a command's
\* region, another region's value): the store keeps it if it is not older, and tells whoever
\* listens there. The app takes the region off the page (its teardown ends its visit: the
\* subscription and the island go with it) and puts it back (its last value is applied again).
\*
\* A static value at an address listens there (a subscription the visit holds; the store hands it
\* what it holds there at once) and paints its own HTML unless the store holds a newer answer there
\* or what is on screen at that address is newer. A static value at another address, or none, is a
\* new visit: the old subscription ends with the old one. What is on screen keeps the order and the
\* address it was painted at, past a leave: an order compares only within its address. An
\* interactive value ends the static visit and hydrates its island once its code lands; a static
\* value meanwhile, or a leave, lets the island go (its code, landing later, mounts nothing).
\*
\* Each app step is the code's whole answer to it: the code runs to its next wait inside the step
\* (a subscriber's paint posted while the tick holds the turn runs as the tick waits). The island's
\* hydrate is one step past its code landing (`Lands`), and one step of a put-back when its code is
\* in, though live_hydrate still waits on the DOM, its load slot, the page's values and Kit's page
\* before it mounts: a leave or a static value there is not a state of the design. The code drops
\* that hydrate as it does one whose code has not landed (`ours()`, the live epoch), and the rig
\* sees only its end.
\*
\* A tick handed to a region off the page only becomes its last value (its mailbox is closed). What
\* the island's own code does is RegionWake's; here it returns. A value that never went through the
\* store (a tick that takes a ticket of its own) is left out. So are answers with no data version at
\* an address whose other answers have one: by arrival against one and by data against another, the
\* order is not transitive, and a region put back can paint its last value over the answer the store
\* moved on to (a value at data 2, then an answer with none, then one at data 1: the store keeps the
\* last, and the put-back value is newer data than it: #3094, which decides the order there).
EXTENDS Prelude, Planted

CONSTANTS Addresses, MaxData, MaxStamps, MaxVisits, MaxIslands

\* Every answer at an address carries a data version (see the header).
Datas == 1..MaxData

VARIABLES dom, visits, live, at, val, subs, ord, face, store, stamps, code, island, islands

vars == <<dom, visits, live, at, val, subs, ord, face, store, stamps, code, island, islands>>

P == INSTANCE LiveTickPromise

NoOrder == [v |-> 0, d |-> 0]
OrderOf(f) == [v |-> f.v, d |-> f.d]
\* Where `f` stands once painted over `over`: its data version, and the later arrival of the two.
StandsAt(over, f) == [v |-> IF over.v > f.v THEN over.v ELSE f.v, d |-> f.d]

NoOrd == [addr |-> "none", v |-> 0, d |-> 0]
Empty == [addr |-> "empty", id |-> 0, v |-> 0, d |-> 0]
IslandFace == [addr |-> "island", id |-> 0, v |-> 0, d |-> 0]
NoValue == [kind |-> "none", addr |-> "none", v |-> 0, d |-> 0, id |-> 0]
Unstored == [v |-> 0, d |-> 0, id |-> 0]

\* The answer a value or a frame at `a` puts on screen.
Shown(a, f) == [addr |-> a, id |-> f.id, v |-> f.v, d |-> f.d]

Init ==
    /\ dom = "in"
    /\ visits = 1
    /\ live = "idle"
    /\ at = "none"
    /\ val = NoValue
    /\ subs = [a \in Addresses |-> 0]
    /\ ord = NoOrd
    /\ face = Empty
    /\ store = [a \in Addresses |-> Unstored]
    /\ stamps = 0
    /\ code = "none"
    /\ island = FALSE
    /\ islands = 0

\* The order painted at `a`: what is on screen, when it was painted at `a`.
LastAt(o, a) ==
    IF o.addr = a \/ (Bug("order_shared") /\ o.addr # "none") THEN [v |-> o.v, d |-> o.d]
    ELSE NoOrder

\* A frame `f` at `a`, handed to a subscriber there: it paints unless it is older than what is on
\* screen at `a`. Off the page it paints nothing, but its order is kept.
Frame(s, a, f, on) ==
    LET last == LastAt(s.ord, a) IN
    IF P!Older(OrderOf(f), last) THEN s
    ELSE [ord |-> [addr |-> a, v |-> StandsAt(last, f).v, d |-> f.d],
          face |-> IF on THEN Shown(a, f) ELSE s.face]

\* Each of the `n` subscribers at `a` is handed `f`, in turn.
Told(s, a, f, n, on) ==
    IF n = 0 THEN s
    ELSE IF n = 1 THEN Frame(s, a, f, on)
    ELSE Frame(Frame(s, a, f, on), a, f, on)

\* The store keeps `f` at `a` unless it is older than what it holds there.
Keeps(a, f) == ~P!Older(OrderOf(f), OrderOf(store[a]))

\* A static value `mine` at `a`, applied: a new visit, listening at `a`, unless it is static at
\* `a` already; then its own HTML unless the store holds a newer answer there (`held`) or what is
\* on screen at `a` is newer; then what the store handed the new subscription.
Static(s, sb, a, mine) ==
    LET kept == Bug("live_url_kept") /\ live = "static" /\ at # "none"
        listens == ~kept /\ (live # "static" \/ at # a)
        ends == listens /\ live = "static" /\ at # "none" /\ ~Bug("old_listener_kept")
        subs1 == IF ends THEN [subs EXCEPT ![at] = @ - 1] ELSE subs
        held == IF sb[a].v = 0 \/ (sb[a].v = mine.v /\ sb[a].d = mine.d) THEN NoOrder
                ELSE OrderOf(sb[a])
        last == LastAt(s.ord, a)
        paints == Bug("tick_unordered")
                  \/ (~P!Older(OrderOf(mine), held) /\ ~P!Older(OrderOf(mine), last))
        s2 == IF paints
              THEN [ord |-> [addr |-> a,
                             v |-> StandsAt(IF held.v > last.v THEN held ELSE last, mine).v,
                             d |-> mine.d],
                    face |-> Shown(a, mine)]
              ELSE s
        s3 == IF listens /\ sb[a].v # 0 THEN Frame(s2, a, sb[a], TRUE) ELSE s2
    IN /\ ord' = s3.ord
       /\ face' = s3.face
       /\ subs' = IF listens THEN [subs1 EXCEPT ![a] = @ + 1] ELSE subs1
       /\ at' = IF listens THEN a ELSE at
       /\ live' = "static"
       /\ island' = FALSE

\* A static value with no address, `mine`, applied: a new visit at none, unless it is static at
\* none already; it paints its own HTML, and nothing is on screen at an address.
Plain(mine) ==
    LET kept == Bug("live_url_kept") /\ live = "static"
        ends == ~kept /\ live = "static" /\ at # "none" /\ ~Bug("old_listener_kept")
    IN /\ subs' = IF ends THEN [subs EXCEPT ![at] = @ - 1] ELSE subs
       /\ at' = IF kept THEN at ELSE "none"
       /\ ord' = IF Bug("order_shared") THEN ord ELSE NoOrd
       /\ face' = Shown("none", mine)
       /\ live' = "static"
       /\ island' = FALSE

\* An interactive value applied: the static visit ends, the island's HTML goes in, and it hydrates
\* once its code is in (at once, when it already landed).
Island ==
    LET ends == live = "static" /\ at # "none" /\ ~Bug("island_keeps_listener") IN
    /\ subs' = IF ends THEN [subs EXCEPT ![at] = @ - 1] ELSE subs
    /\ at' = "none"
    /\ ord' = NoOrd
    /\ IF code = "landed"
       THEN live' = "live" /\ island' = TRUE /\ face' = IslandFace /\ UNCHANGED code
       ELSE /\ live' = "hydrating"
            /\ island' = FALSE
            /\ face' = IslandFace
            /\ code' = "asked"

\* A value at `a` with data version `d` comes: transport writes it to the store (its subscribers
\* there are told), and hands it to the region, its last value. On the page, it is applied.
Tick(a, d) ==
    /\ stamps < MaxStamps
    /\ LET n == stamps + 1
           f == [v |-> n, d |-> d, id |-> n]
           keep == Keeps(a, f)
           sb == IF keep THEN [store EXCEPT ![a] = f] ELSE store
           s1 == IF keep THEN Told([ord |-> ord, face |-> face], a, f, subs[a], dom = "in")
                 ELSE [ord |-> ord, face |-> face]
       IN /\ stamps' = n
          /\ store' = sb
          /\ val' = [kind |-> "static", addr |-> a, v |-> n, d |-> d, id |-> n]
          /\ IF dom = "in"
             THEN Static(s1, sb, a, f)
             ELSE /\ ord' = s1.ord
                  /\ face' = s1.face
                  /\ UNCHANGED <<live, at, subs, island>>
    /\ UNCHANGED <<dom, visits, code, islands>>

\* A value with no address comes.
TickPlain ==
    /\ stamps < MaxStamps
    /\ LET n == stamps + 1 IN
       /\ stamps' = n
       /\ val' = [kind |-> "plain", addr |-> "none", v |-> n, d |-> 0, id |-> n]
       /\ IF dom = "in" THEN Plain([v |-> n, d |-> 0, id |-> n])
          ELSE UNCHANGED <<live, at, subs, ord, face, island>>
    /\ UNCHANGED <<dom, visits, store, code, islands>>

\* An interactive value comes, on the page.
TickIsland ==
    /\ dom = "in"
    /\ islands < MaxIslands
    /\ islands' = islands + 1
    /\ val' = [kind |-> "island", addr |-> "none", v |-> 0, d |-> 0, id |-> 0]
    /\ Island
    /\ UNCHANGED <<dom, visits, store, stamps>>

\* An answer at `a` with data version `d` lands from elsewhere: the store keeps it unless it is
\* older, and tells whoever listens there.
Writes(a, d) ==
    /\ stamps < MaxStamps
    /\ LET n == stamps + 1
           f == [v |-> n, d |-> d, id |-> n]
           keep == Keeps(a, f)
           s1 == IF keep THEN Told([ord |-> ord, face |-> face], a, f, subs[a], dom = "in")
                 ELSE [ord |-> ord, face |-> face]
       IN /\ stamps' = n
          /\ store' = IF keep THEN [store EXCEPT ![a] = f] ELSE store
          /\ ord' = s1.ord
          /\ face' = s1.face
    /\ UNCHANGED <<dom, visits, live, at, val, subs, code, island, islands>>

\* The app takes the region off the page: its teardown ends its visit (its subscription, its
\* island), and what is on screen stays, but an island's markup goes with the island.
Leaves ==
    /\ dom = "in"
    /\ dom' = "out"
    /\ LET kept == Bug("leave_keeps_listener") /\ live = "static" IN
       /\ subs' = IF ~kept /\ live = "static" /\ at # "none" THEN [subs EXCEPT ![at] = @ - 1]
                  ELSE subs
       /\ live' = IF kept THEN live ELSE "idle"
       /\ at' = IF kept THEN at ELSE "none"
    /\ island' = FALSE
    /\ face' = IF island THEN Empty ELSE face
    /\ UNCHANGED <<visits, val, ord, store, stamps, code, islands>>

\* The app puts it back: a new lifetime, and an idle region takes its last value again.
PutsBack ==
    /\ dom = "out"
    /\ visits < MaxVisits
    /\ dom' = "in"
    /\ visits' = visits + 1
    /\ IF live # "idle" \/ val.kind = "none" \/ Bug("put_back_forgets")
       THEN UNCHANGED <<live, at, subs, ord, face, island, code>>
       ELSE IF val.kind = "static"
       THEN Static([ord |-> ord, face |-> face], store, val.addr, val) /\ UNCHANGED code
       ELSE IF val.kind = "plain"
       THEN Plain(val) /\ UNCHANGED code
       ELSE Island
    /\ UNCHANGED <<val, store, stamps, islands>>

App ==
    \/ \E a \in Addresses, d \in Datas : Tick(a, d)
    \/ TickPlain
    \/ TickIsland
    \/ \E a \in Addresses, d \in Datas : Writes(a, d)
    \/ Leaves
    \/ PutsBack

\* The island's code lands. A region still hydrating it mounts it; one that moved on, or left,
\* mounts nothing.
Lands ==
    /\ code = "asked"
    /\ code' = "landed"
    /\ IF live = "hydrating" /\ ~Bug("island_never_mounts")
       THEN live' = "live" /\ island' = TRUE
       ELSE UNCHANGED <<live, island>>
    /\ UNCHANGED <<dom, visits, at, val, subs, ord, face, store, stamps, islands>>

\* What is owed: the island's code, once asked for, lands, and a region hydrating it gets on.
Owers == {"island"}
Busy(o) == code = "asked" \/ live = "hydrating"
OwedBy(o) == Lands

\* The newest answer for the region its value is: the store's at its address, or its own HTML.
Latest == IF val.addr \in Addresses THEN <<val.addr, store[val.addr].id>> ELSE <<"none", val.id>>

ShowsItsValue == P!Follows(dom = "in" /\ val.kind \in {"static", "plain"}, <<face.addr, face.id>>,
                           Latest)
ListensWhereItShows == \A a \in Addresses :
    P!ListensWhereItShows(subs[a], dom = "in" /\ val.kind = "static" /\ val.addr = a)
KeepsNewest == [][P!KeepsNewest(face' # face, face'.addr = face.addr /\ face.addr \in Addresses,
                                OrderOf(face'), OrderOf(face))]_vars
Settles == ~P!Settles(live = "hydrating") ~> P!Settles(live = "hydrating")
====
