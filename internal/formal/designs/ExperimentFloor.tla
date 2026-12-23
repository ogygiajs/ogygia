---- MODULE ExperimentFloor ----
\* An experiment's floor and its pure form (packages/flags/src/pure.ts: `decidePure`; packages/flags/
\* src/floor.ts: the pipeline's floor; packages/flags/src/catalog.ts: `checkSplit`'s
\* `flags_split_moved`), with core's mint rule (packages/core/src/server/visitor.ts: `VidMint`) and
\* the edge's record of it (packages/postrender/src/edge/record.ts).
\*
\* One experiment, A, of three arms (control first, then `t1`, `t2`), in a layer of two lanes where
\* it holds lane 0, beside a member B that holds lane 1. Its program: weights over four buckets, a
\* traffic share of halves, a holdout of halves with a revision, a schedule that ends at tick 1. A key
\* is a visitor's identity as the salts see it: its split bucket (0..3), its traffic half, its
\* holdout half and its lane (each salt is independent, so the keys cover every combination), or
\* nobody. A key is let in when it is not held, in A's lanes, and under the traffic share; then the
\* split picks its arm: control takes the bottom buckets, the treatments the top ones, from the top
\* down in declared order. The member buckets on the browser (`og-vid`) or on the person (`sub`),
\* fixed at its declaration; a browser member is pure.
\*
\* The app's steps: the clock passes the schedule's end; the weights or the traffic are ramped; the
\* holdout's share or revision is raised; B is declared into A's lane (refused, `flags_layer_overlap`);
\* a visit reaches the edge or origin, with an `og-vid` or without, with the consent cookie or
\* without, under the mint rule (none, or consent required). After each, the decision of every key is
\* made again: the floor's, the pure form's, and a request's for every person and browser id.
\*
\* Not modelled: `eligible`, `target` and `rule` (each makes a member impure; FlagDecide reads them),
\* a member's `revision` (a ramp keeps it), more than one layer, stored entries (StoredAssignment's),
\* and the bytes of a program (the 512-byte bound is a test of the serializer).
EXTENDS Prelude, Planted

\* Sites: where a first visit may arrive ("edge", "origin").
CONSTANTS Sites

Arms == {"control", "t1", "t2"}
\* Weights in buckets of four, by arm.
Weights == {[control |-> 2, t1 |-> 1, t2 |-> 1], [control |-> 1, t1 |-> 1, t2 |-> 2],
            [control |-> 1, t1 |-> 2, t2 |-> 1]}
\* The tick the schedule ends at: it runs while the clock is before it.
End == 1
LanesA == {0}

Keys == [id : {TRUE}, s : 0..3, t : 0..1, h : 0..1, l : 0..1]
              \cup {[id |-> FALSE, s |-> 0, t |-> 0, h |-> 0, l |-> 0]}
NoKey == [id |-> FALSE, s |-> 0, t |-> 0, h |-> 0, l |-> 0]
Consents == {"none", "yes", "no"}

\* id: whose key the member buckets on. rule: the mint rule ("open", or "consent": the consent
\* cookie must say yes). prog: the program (weights, traffic share, holdout share and revision, B's
\* lanes). now: the clock. maps: every key's decision by the floor (`fl`, its arm and the step that
\* took it) and by `decidePure` (`pu`), whose key a request is bucketed on (`by`: a request's
\* decision is the floor's of that key, `Asked`), each key's place in A's and B's lanes, and
\* whether the member is pure. last: the last step.
VARIABLES id, rule, prog, now, maps, last

vars == <<id, rule, prog, now, maps, last>>

P == INSTANCE ExperimentFloorPromise

P0 == [w |-> [control |-> 2, t1 |-> 1, t2 |-> 1], tr |-> 1, hp |-> 0, hr |-> 0, lb |-> "apart"]

LanesB(p) == IF p.lb = "overlap" THEN {0, 1} ELSE {1}

\* The arm of split bucket s under weights w: control at the bottom, the treatments from the top
\* down (with bucket_from_bottom, from control up).
Bucket(w, s, planted) ==
    IF s < w.control THEN "control"
    ELSE IF planted /\ Bug("bucket_from_bottom")
         THEN (IF s < w.control + w.t1 THEN "t1" ELSE "t2")
         ELSE (IF s >= 4 - w.t1 THEN "t1" ELSE "t2")

\* The decision of key k under program p at clock n, by the floor or (pure) by `decidePure`.
\* `planted`: the step's own decision, where a planted bug may act.
Decide(k, p, n, planted, pure) ==
    LET tpct == IF planted /\ Bug("traffic_shares_split_salt") THEN k.s \div 2 ELSE k.t
        held == (k.h + p.hr) % 2 < p.hp /\ ~(pure /\ planted /\ Bug("pure_skips_holdout")) IN
    IF n >= End /\ ~(planted /\ Bug("schedule_ignored")) THEN [arm |-> "control", by |-> "schedule"]
    ELSE IF ~k.id THEN [arm |-> "control", by |-> "no-identity"]
    ELSE IF held THEN [arm |-> "control", by |-> "holdout"]
    ELSE IF k.l \notin LanesA THEN [arm |-> "control", by |-> "layer"]
    ELSE IF tpct >= p.tr THEN [arm |-> "control", by |-> "traffic"]
    ELSE [arm |-> Bucket(p.w, k.s, planted), by |-> "weights"]

\* Whether key s names someone.
Someone(s) == s.id

\* Whose key a request is bucketed on: the person's, the browser id's, or (with
\* key_from_app_visitor) the person's when it names someone and else the browser id's (with
\* user_hashes_vid, a user member's is the browser id's).
KeyRule(planted) ==
    IF id = "user"
    THEN (IF planted /\ Bug("user_hashes_vid") THEN "browser" ELSE "person")
    ELSE (IF planted /\ Bug("key_from_app_visitor") THEN "someone" ELSE "browser")



Maps(p, n, planted) ==
    LET fl == [k \in Keys |-> Decide(k, p, n, planted, FALSE)] IN
    [fl |-> fl,
     pu |-> [k \in Keys |-> Decide(k, p, n, planted, TRUE).arm],
     by |-> KeyRule(planted),
     ina |-> [k \in Keys |-> k.l \in LanesA],
     inb |-> [k \in Keys |-> k.l \in LanesB(p)],
     pure |-> id = "browser" \/ (planted /\ Bug("user_flag_pure"))]

Init ==
    /\ id \in {"browser", "user"}
    /\ rule \in {"open", "consent"}
    /\ prog = P0
    /\ now = 0
    /\ maps = Maps(P0, 0, FALSE)
    /\ last = [kind |-> "none"]

\* The program becomes p, at clock n, after a step that says said.
Becomes(p, n, l) ==
    /\ prog' = p
    /\ now' = n
    /\ maps' = Maps(p, n, TRUE)
    /\ last' = l
    /\ UNCHANGED <<id, rule>>

\* The clock passes the schedule's end.
Tick == now < End /\ Becomes(prog, now + 1, [kind |-> "tick", said |-> FALSE])

\* The weights are ramped to w: said unless it raises the last-declared treatment out of control.
RampWeights(w) ==
    /\ w # prog.w
    /\ LET last_raise == w.t2 > prog.w.t2 /\ w.t1 = prog.w.t1 IN
       Becomes([prog EXCEPT !.w = w], now, [kind |-> "weights", said |-> ~last_raise])

\* The traffic share is ramped up or down: a lowering is said while the member is kept by hash
\* (with traffic_lowered_unwarned, never).
RampTraffic ==
    LET up == prog.tr = 1 IN
    Becomes([prog EXCEPT !.tr = IF up THEN 2 ELSE 1], now,
            [kind |-> "traffic",
             said |-> ~up /\ maps.pure /\ ~Bug("traffic_lowered_unwarned")])

\* The holdout's share (from none to half) or its revision is raised: said while A runs (with
\* holdout_change_silent, never).
ChangeHoldout(what) ==
    /\ IF what = "pct" THEN prog.hp = 0 ELSE prog.hr = 0
    /\ LET p == IF what = "pct" THEN [prog EXCEPT !.hp = 1] ELSE [prog EXCEPT !.hr = 1] IN
       Becomes(p, now, [kind |-> "holdout", running |-> now < End,
                        said |-> now < End /\ ~Bug("holdout_change_silent")])

\* B is declared into A's lane: refused, `flags_layer_overlap` (with lanes_overlap_ignored, taken).
DeclareOverlap ==
    Becomes(IF Bug("lanes_overlap_ignored") THEN [prog EXCEPT !.lb = "overlap"] ELSE prog, now,
            [kind |-> "declare", said |-> ~Bug("lanes_overlap_ignored")])

\* A visit reaches the edge or origin with consent c, carrying an `og-vid` (sent) or not. A first
\* visit mints one when the rule holds; a sent one is the key only while the rule holds (with
\* sent_vid_used_without_consent, always), and origin's answer deletes it when it does not (with
\* withdrawn_vid_kept, never); the edge's record names the id under the same rule.
Visit(at, c, sent) ==
    LET holds == rule = "open" \/ c = "yes" IN
    Becomes(prog, now,
            [kind |-> "visit", at |-> at, holds |-> holds, sent |-> sent,
             minted |-> ~sent /\ (holds \/ (at = "edge" /\ Bug("edge_mints_without_consent"))),
             used |-> holds \/ (sent /\ Bug("sent_vid_used_without_consent")),
             cleared |-> at = "origin" /\ sent /\ ~holds /\ ~Bug("withdrawn_vid_kept"),
             logged |-> at = "edge" /\ (holds \/ Bug("vid_logged_without_consent"))])

App ==
    \/ Tick
    \/ \E w \in Weights : RampWeights(w)
    \/ RampTraffic
    \/ \E what \in {"pct", "rev"} : ChangeHoldout(what)
    \/ DeclareOverlap
    \/ \E at \in Sites, c \in Consents, sent \in BOOLEAN : Visit(at, c, sent)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

LayerExclusive == \A k \in Keys : P!LayerExclusive(maps.ina[k], maps.inb[k])

\* The arms a ramp raised: those whose weight rose, or every arm when traffic rose.
Into == IF last'.kind = "weights" THEN {a \in Arms : prog'.w[a] > prog.w[a]} ELSE Arms
RampMonotone ==
    [][last'.kind \in {"weights", "traffic"} /\ id = "browser" =>
         \A k \in Keys : P!RampMonotone(maps.fl[k].arm, maps'.fl[k].arm, Into, last'.said)]_vars

PureIsFloor == maps.pure => \A k \in Keys : P!PureIsFloor(maps.pu[k], maps.fl[k].arm)
ScheduleBounded == \A k \in Keys : P!ScheduleBounded(now >= End, maps.fl[k].arm)
PureExcludesUser == P!PureExcludesUser(id = "user", maps.pure)
\* The arm a request of person s with browser id v gets: the floor's of the key it is bucketed on.
Asked(s, v) ==
    LET k == CASE maps.by = "person" -> s
               [] maps.by = "browser" -> v
               [] OTHER -> IF Someone(s) THEN s ELSE v
    IN maps.fl[k].arm
UserAcrossBrowsers ==
    id = "user" => \A s, v \in Keys : P!UserAcrossBrowsers(Someone(s), Asked(s, v), Asked(s, NoKey))
KeyIsEdgeKey == id = "browser" => \A s, v \in Keys : P!KeyIsEdgeKey(Asked(s, v), maps.pu[v])
MintOnlyWithConsent == last.kind = "visit" => P!MintOnlyWithConsent(last.minted, last.holds)
LogOnlyWithConsent == last.kind = "visit" => P!LogOnlyWithConsent(last.logged, last.holds)
UseOnlyWithConsent == last.kind = "visit" => P!UseOnlyWithConsent(last.used, last.holds)
WithdrawnIdDeleted ==
    last.kind = "visit" /\ last.at = "origin" =>
        P!WithdrawnIdDeleted(last.sent, last.holds, last.cleared)
HoldoutChangeWarned == last.kind = "holdout" => P!HoldoutChangeWarned(last.running, last.said)
TrafficIndependent ==
    \A a \in Arms :
        P!TrafficIndependent(prog.w[a] > 0 /\ \E k \in Keys : maps.fl[k].by = "weights",
                             \E k \in Keys : maps.fl[k].by = "weights" /\ maps.fl[k].arm = a)
====
