---- MODULE DevServersPromise ----
\* What a plugin's open dev servers owe the server modules they load, from internal/notes/
\* INVARIANTS.md (DEV-SERVERS) and the JSDoc of packages/compiler/src/dev-bridge.ts, with no
\* mechanism. A server module reads the compiler through a bridge, by the key its load wrote.
EXTENDS Prelude

\* DEV-SERVERS: "The load hook finds the server a module is loaded for (by the hook's environment)
\* and writes that server's key into the module's text". A load for an open server writes its own
\* key.
OwnKey(open, key, s) == open => key = s

\* DEV-SERVERS: "A late load for a closed server whose plugin still serves another reads that
\* server's bridge"; "A hook runs on the open server holding its environment, else the newest one it
\* serves still open". A load for a closed server writes the key of the newest open server its
\* plugin serves, or none when it serves none.
LateKey(open, key, newest) == ~open => key = newest

\* DEV-SERVERS: "Each plugin keeps a registry of the dev servers it serves: each `configureServer`
\* adds its server, with its environments and bridge key, under that server's own scope, so a
\* closing server leaves it, and its bridge, by itself". A server's bridge is there exactly while
\* the server is open.
BridgeWhileOpen(bridge, open) == bridge <=> open

\* DEV-SERVERS: "a module of a closed server reads nothing once its plugin serves no open server".
\* A module whose key names a closed server reads nothing.
ClosedReadsNothing(open, ans) == ~open => ans = "nothing"

\* DEV-SERVERS: "a plugin reads only the servers it serves, never another ogygia()'s on the same
\* root". A module reads the compiler of the plugin that loaded it, never another's.
NeverAnother(ans, by, own) == ans = "compiler" => by = own

\* DEV-SERVERS: a bridge "reads the compiler the plugin session holds when it is asked".
\* dev-bridge.ts: "what its generated server modules read off the compiler serving it, as they
\* run". What a read answers is the compiler its session holds as it reads, not one it held
\* before.
HoldsNow(ans, got, now) == ans = "compiler" => got = now

\* vite/session.ts `compiler_of`: a hook that needs the compiler is "refused before the build is
\* resolved"; messages.ts plugin_session_order: "A hook that needs the compiler runs after that"
\* (`configResolved`). A read through a bridge that is there, while its plugin's session holds no
\* compiler (between a `config` and its `configResolved`), is refused, never answered from a
\* compiler the session held before (#2795 asks whether it should be).
RefusedUnresolved(there, now, ans) == there /\ now = 0 => ans = "refused"

\* DEV-SERVERS: "what the compiler hands out once (moved modules, closure marks, route answers, a
\* host's islands) is dropped from every open server it serves, and so is a deleted island entry's
\* full reload". A drop reaches exactly the open servers of its plugin.
ReachesEveryOpen(reached, open) == reached = open
====
