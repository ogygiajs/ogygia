---- MODULE Prelude ----
\* Words the promises share.
EXTENDS Naturals, Sequences, FiniteSets

Range(s) == {s[i] : i \in DOMAIN s}

\* The first place of x in s (0 when s does not hold it).
Pos(s, x) == IF \E i \in DOMAIN s : s[i] = x THEN CHOOSE i \in DOMAIN s : s[i] = x ELSE 0

\* s is the start of t.
IsPrefix(s, t) == Len(s) <= Len(t) /\ SubSeq(t, 1, Len(s)) = s

\* The things in s come in the order they come in t.
InOrderOf(s, t) == \A i, j \in DOMAIN s : i < j => Pos(t, s[i]) < Pos(t, s[j])
====
