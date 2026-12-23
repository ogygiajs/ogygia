---- MODULE ExperimentFloorPromise ----
\* What an experiment's declaration owes the visitors it splits and the analysis that reads it, from
\* the flags docs' experiments, identity and consent pages (`15-flags`) and the JSDoc of
\* `@ogygia/flags/pure` (`decidePure`), with no mechanism. The floor decides a member from its
\* declaration, the visitor's key and the clock: schedule, holdout, layer lanes, traffic, split.
EXTENDS Prelude

Control == "control"

\* "A layer makes its members mutually exclusive: each visitor has one lane in each layer, and a lane
\* belongs to at most one member." No visitor is in two members' lanes of one layer.
LayerExclusive(in_one, in_other) == ~(in_one /\ in_other)

\* "Raising the last-declared treatment, or any treatment of a two-variant flag, moves visitors only
\* from control into it", and "raising traffic adds visitors without moving anyone already in". Any
\* other change that moves an assigned visitor is said with `flags_split_moved`. A visitor's arm after
\* a ramp is the one before, or it left control for an arm the ramp raised, or the change was said.
RampMonotone(before, after, into, said) ==
    said \/ before = after \/ (before = Control /\ after \in into)

\* "Origin and the edge run the same code for pure flags, so they can't disagree: origin's own split
\* calls the same `decidePure` the edge does." For a pure member, `decidePure` answers what the floor does, for every visitor.
PureIsFloor(pure, floor) == pure = floor

\* "Outside `[start, end)` a member reads its control", for every visitor.
ScheduleBounded(outside, got) == outside => got = Control

\* "An `identity: 'user'` member hashes `sub`, which no edge sees, so it is never pure."
PureExcludesUser(user, pure) == user => ~pure

\* "One arm per person across browsers", and an anonymous visitor reads "control, by: 'no-identity'".
\* A request of a person gets the arm it gets with no browser id at all; a request with no person
\* reads control.
UserAcrossBrowsers(person, got, without_browser) ==
    IF person THEN got = without_browser ELSE got = Control

\* "The browser key is core's `og-vid`, always": "edge and origin agree by construction", whatever
\* the app's `visitor` returns. Origin's arm for a request is the arm the edge decides from its
\* `og-vid`.
KeyIsEdgeKey(origin, edge) == origin = edge

\* "The edge and origin mint `og-vid` only under the one consent rule the page's `og-vary` header
\* carries."
MintOnlyWithConsent(minted, rule_holds) == minted => rule_holds

\* "An edge log record names `og-vid` only under that same rule."
LogOnlyWithConsent(logged, rule_holds) == logged => rule_holds

\* "Once the consent cookie no longer says `yes`, a browser's `og-vid` is ignored at origin and at
\* the edge, and hashed flags read control again." A browser id is a request's key only under the
\* rule.
UseOnlyWithConsent(used, rule_holds) == used => rule_holds

\* "The next origin response that reads a hashed flag deletes the `og-vid` the browser still
\* sends", and deletes none otherwise.
WithdrawnIdDeleted(sent, rule_holds, deleted) == deleted = (sent /\ ~rule_holds)

\* "A holdout change also warns with `flags_split_moved` while an experiment in its scope is
\* running."
HoldoutChangeWarned(running, said) == running => said

\* "Split and traffic use independent salts, so ... their arm is drawn independently of the decision
\* to let them in." Each arm with a weight is drawn among the visitors the experiment lets in.
TrafficIndependent(weighted, drawn) == weighted => drawn
====
