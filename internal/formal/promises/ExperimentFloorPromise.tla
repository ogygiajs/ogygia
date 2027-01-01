---- MODULE ExperimentFloorPromise ----
\* What an experiment's declaration owes the visitors it splits and the analysis that reads it, from
\* the flags docs' experiments, identity and consent pages (`15-flags`) and the JSDoc of
\* `@ogygia/flags/pure` (`decidePure`), with no mechanism. The floor decides a member from its
\* declaration, the visitor's key and the clock: schedule, holdout, layer lanes, traffic, split.
EXTENDS Prelude

Control == "control"

\* "A layer enforces mutual exclusion by giving each visitor a single lane in the layer and letting
\* each experiment claim a disjoint slice of lanes." No visitor is in two members' lanes of one
\* layer.
LayerExclusive(in_one, in_other) == ~(in_one /\ in_other)

\* "Raising the last-declared treatment, or any treatment of a two-variant flag, moves visitors only
\* from control into it", and "increasing `traffic` admits new visitors without shifting anyone
\* already assigned". Any other change that moves an assigned visitor is said with
\* `flags_split_moved`. A visitor's arm after a ramp is the one before, or it left control for an arm
\* the ramp raised, or the change was said.
RampMonotone(before, after, into, said) ==
    said \/ before = after \/ (before = Control /\ after \in into)

\* "Origin and edge cannot drift because both execute the exact same `decidePure` implementation."
\* For a pure member, `decidePure` answers what the floor does, for every visitor.
PureIsFloor(pure, floor) == pure = floor

\* "Outside `[start, end)`, the member resolves to its control", for every visitor.
ScheduleBounded(outside, got) == outside => got = Control

\* "Because an `identity: 'user'` flag hashes `sub` (which an edge cannot read), it is never pure."
PureExcludesUser(user, pure) == user => ~pure

\* "One arm per person across browsers", and an anonymous visitor reads "control, by: 'no-identity'".
\* A request of a person gets the arm it gets with no browser id at all; a request with no person
\* reads control.
UserAcrossBrowsers(person, got, without_browser) ==
    IF person THEN got = without_browser ELSE got = Control

\* "The browser key is always core's `og-vid` cookie": "origin and edge always hash the same cookie
\* with the same code and agree by construction", whatever the app's `visitor` returns. Origin's arm
\* for a request is the arm the edge decides from its `og-vid`.
KeyIsEdgeKey(origin, edge) == origin = edge

\* "Because the consent rule travels in the page's `og-vary` header, the edge enforces the exact same
\* rule as origin: it only mints `og-vid`."
MintOnlyWithConsent(minted, rule_holds) == minted => rule_holds

\* "only logs `og-vid` in CDN access logs when consent is present."
LogOnlyWithConsent(logged, rule_holds) == logged => rule_holds

\* "As soon as the consent cookie no longer equals `yes`, any existing `og-vid` is ignored at both
\* origin and the edge, and hashed flags revert to control." A browser id is a request's key only
\* under the rule.
UseOnlyWithConsent(used, rule_holds) == used => rule_holds

\* "The next origin response that reads a hashed flag clears the stale `og-vid` cookie", and deletes
\* none otherwise.
WithdrawnIdDeleted(sent, rule_holds, deleted) == deleted = (sent /\ ~rule_holds)

\* "Changing a holdout while an experiment in its scope is active also triggers `flags_split_moved`."
HoldoutChangeWarned(running, said) == running => said

\* "Traffic and variant splits use independent salts ... variant assignment is statistically
\* independent of admission." Each arm with a weight is drawn among the visitors the experiment lets
\* in.
TrafficIndependent(weighted, drawn) == weighted => drawn
====
