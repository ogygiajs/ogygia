---- MODULE DevServers ----
\* The dev servers one root's `ogygia()` plugins serve, and the bridges their server modules read
\* (packages/compiler/src/vite/index.ts: the plugin's `dev_open` registry, `serving`,
\* `on_every_open_server`, `configureServer`, `closeBundle`, `watchChange`, the load hook's
\* `dev_bridge`; dev-bridge.ts: `open_dev_bridge`, `dev_bridge_call`; vite/session.ts: the plugin
\* session).
\*
\* Each plugin (one `ogygia()`) has its session: Vite runs its `config` hook (the session goes to
\* `configured`) and its `configResolved` (to `resolved`, holding a compiler made for that build; a
\* resolve with no config since makes one too). A plugin whose session is resolved opens a dev
\* server (`configureServer`): the server joins the plugin's registry with a bridge of its own,
\* whose key is new. A server closes (its HTTP server closes, or Vite ends its environment's
\* bundle): it leaves the registry and its bridge goes. A server module is loaded for a server (the
\* load hook, run with that server's environment, open or closed): the hook finds the server it
\* runs on and writes that server's key into the module's text, or none. A request reads the
\* module's last load (its module calls the bridge under that key): the compiler the bridge's
\* plugin's session holds as it reads, nothing once the bridge is gone, or a refusal while that
\* session holds no compiler (between a `config` and its `configResolved`). A watcher event is
\* heard on a server (a deleted island entry): its full reload is sent to every open server of the
\* plugin that heard it.
\*
\* Servers are numbered in the order they open (the lowest not yet opened opens next). Each hook
\* runs on the plugin's own registry: the hooks that read the compiler (a load, a watcher event)
\* run while its session is resolved (`compiler_of` refuses them otherwise, as it refuses a read).
\*
\* Not modelled: a hook with no environment (it runs on the newest open server, as a late load
\* does), the route watch's second reads and replays (their timers: route-watch.ts), the moved
\* modules and closure marks a transform drops (the same `drop_on_every_open_server` as a deleted
\* entry's reload), and what the compiler answers (its og.$ factories).
EXTENDS Prelude, Planted

CONSTANTS Plugins, S, MaxBuilds

Servers == 1..S

\* built: how many builds the root's plugins resolved in all (MaxBuilds bounds them all, not each
\* plugin's: a plugin resolved twice and two plugins resolved once each are both in reach, at about
\* a quarter of the states). session: each plugin's session, made: how many compilers its resolves
\* made (the one it holds is the last). server: each server `none` (not opened yet), `open` or
\* `closed`; owner: the plugin that opened it; with: the compiler its plugin held as it opened;
\* bridge: its bridge is there; key: the key its last module load wrote (`<<>>`: never loaded; 0:
\* none). last: what the last load, read or watcher event saw: a load, the key it wrote, whether
\* its server was open and the newest open server of its plugin then; a read, what it answered,
\* whether the bridge its key names was there, whose compiler and which one, what that plugin's
\* session held then, and whether the server its key names was open; an event, the servers its
\* reload reached and the open servers of the plugin that heard it.
VARIABLES built, session, made, server, owner, with, bridge, key, last

vars == <<built, session, made, server, owner, with, bridge, key, last>>

P == INSTANCE DevServersPromise

\* The open servers of plugin p, and the newest of them (0: none).
OpenOf(p) == {t \in Servers : server[t] = "open" /\ owner[t] = p}
Newest(p) == IF OpenOf(p) = {} THEN 0 ELSE CHOOSE t \in OpenOf(p) : \A u \in OpenOf(p) : u <= t

\* The compiler plugin p's session holds now (0: none).
Holds(p) == IF session[p] = "resolved" THEN made[p] ELSE 0

Init ==
    /\ built = 0
    /\ session = [p \in Plugins |-> "created"]
    /\ made = [p \in Plugins |-> 0]
    /\ server = [t \in Servers |-> "none"]
    /\ owner = [t \in Servers |-> "none"]
    /\ with = [t \in Servers |-> 0]
    /\ bridge = [t \in Servers |-> FALSE]
    /\ key = [t \in Servers |-> <<>>]
    /\ last = [kind |-> "none"]

\* Vite runs the plugin's `config` hook.
Config(p) ==
    /\ built < MaxBuilds
    /\ session[p] # "configured"
    /\ session' = [session EXCEPT ![p] = "configured"]
    /\ last' = [kind |-> "none"]
    /\ UNCHANGED <<built, made, server, owner, with, bridge, key>>

\* Vite runs its `configResolved`: the session holds a new compiler.
Resolve(p) ==
    /\ built < MaxBuilds
    /\ built' = built + 1
    /\ session[p] # "created"
    /\ session' = [session EXCEPT ![p] = "resolved"]
    /\ made' = [made EXCEPT ![p] = made[p] + 1]
    /\ last' = [kind |-> "none"]
    /\ UNCHANGED <<server, owner, with, bridge, key>>

\* Vite opens a dev server with plugin p (`configureServer`): it joins p's registry, its bridge
\* open.
Open(p) ==
    /\ session[p] = "resolved"
    /\ \E t \in Servers : server[t] = "none"
    /\ LET t == CHOOSE x \in Servers :
                    server[x] = "none" /\ \A y \in Servers : server[y] = "none" => x <= y IN
       /\ server' = [server EXCEPT ![t] = "open"]
       /\ owner' = [owner EXCEPT ![t] = p]
       /\ with' = [with EXCEPT ![t] = made[p]]
       /\ bridge' = [bridge EXCEPT ![t] = TRUE]
    /\ last' = [kind |-> "none"]
    /\ UNCHANGED <<built, session, made, key>>

\* A server closes: it leaves its plugin's registry, and its bridge goes.
Close(t) ==
    /\ server[t] = "open"
    /\ server' = [server EXCEPT ![t] = "closed"]
    /\ bridge' = IF Bug("one_key_per_root") THEN [u \in Servers |-> FALSE]
                 ELSE [bridge EXCEPT ![t] = Bug("bridge_outlives")]
    /\ last' = [kind |-> "none"]
    /\ UNCHANGED <<built, session, made, owner, with, key>>

\* The server a hook run with server t's environment runs on (0: none).
Serving(t) ==
    LET mine == IF Bug("any_plugin") THEN {u \in Servers : server[u] = "open"} ELSE OpenOf(owner[t])
        newest == IF mine = {} THEN 0
                  ELSE CHOOSE u \in mine : \A v \in mine : IF Bug("late_oldest") THEN u <= v ELSE v <= u IN
    IF server[t] = "open" /\ ~Bug("newest_always") THEN t
    ELSE IF Bug("late_reads_nothing") THEN 0
    ELSE newest

\* A server module is loaded for server t (open or closed): it carries the key of the server the
\* hook runs on.
Load(t) ==
    /\ server[t] # "none"
    /\ session[owner[t]] = "resolved"
    /\ key' = [key EXCEPT ![t] = <<Serving(t)>>]
    /\ last' = [kind |-> "load", t |-> t, key |-> Serving(t), open |-> server[t] = "open",
                newest |-> Newest(owner[t])]
    /\ UNCHANGED <<built, session, made, server, owner, with, bridge>>

\* A request reads server t's module: it calls the bridge under the key its last load wrote.
Read(t) ==
    /\ key[t] # <<>>
    /\ LET k == key[t][1]
           by == IF k = 0 THEN "none" ELSE owner[k]
           there == k # 0 /\ bridge[k]
           ans == IF ~there THEN "nothing"
                  ELSE IF Holds(by) # 0 \/ Bug("unresolved_reads_open") THEN "compiler"
                  ELSE "refused" IN
       last' = [kind |-> "read", t |-> t, ans |-> ans, by |-> by, there |-> there,
                got |-> IF ans # "compiler" THEN 0
                        ELSE IF Bug("compiler_at_open") \/ Holds(by) = 0 THEN with[k]
                        ELSE Holds(by),
                now |-> IF k = 0 THEN 0 ELSE Holds(by),
                open |-> k # 0 /\ server[k] = "open"]
    /\ UNCHANGED <<built, session, made, server, owner, with, bridge, key>>

\* The watcher hears a deleted island entry on server t's environment: when its plugin serves an
\* open server, the full reload goes to every open server it serves.
Hear(t) ==
    /\ server[t] # "none"
    /\ session[owner[t]] = "resolved"
    /\ LET at == Serving(t) IN
       last' = [kind |-> "hear", t |-> t,
                reached |-> IF at = 0 THEN {}
                            ELSE IF Bug("reload_heard_only") THEN {at}
                            ELSE IF Bug("reload_any_plugin")
                            THEN {u \in Servers : server[u] = "open"}
                            ELSE OpenOf(owner[t]),
                open |-> OpenOf(owner[t])]
    /\ UNCHANGED <<built, session, made, server, owner, with, bridge, key>>

App ==
    \/ \E p \in Plugins : Config(p)
    \/ \E p \in Plugins : Resolve(p)
    \/ \E p \in Plugins : Open(p)
    \/ \E t \in Servers : Close(t)
    \/ \E t \in Servers : Load(t)
    \/ \E t \in Servers : Read(t)
    \/ \E t \in Servers : Hear(t)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

Loaded == last.kind = "load"
Was == last.kind = "read"
Heard == last.kind = "hear"

OwnKey == Loaded => P!OwnKey(last.open, last.key, last.t)
LateKey == Loaded => P!LateKey(last.open, last.key, last.newest)
BridgeWhileOpen == \A t \in Servers : P!BridgeWhileOpen(bridge[t], server[t] = "open")
ClosedReadsNothing == Was => P!ClosedReadsNothing(last.open, last.ans)
NeverAnother == Was => P!NeverAnother(last.ans, last.by, owner[last.t])
HoldsNow == Was => P!HoldsNow(last.ans, last.got, last.now)
RefusedUnresolved == Was => P!RefusedUnresolved(last.there, last.now, last.ans)
ReachesEveryOpen == Heard => P!ReachesEveryOpen(last.reached, last.open)
====
