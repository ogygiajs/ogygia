---- MODULE Planted ----
\* A planted bug: IF Bug("name") THEN <the bug> ELSE <the design>. A run names the bugs it plants
\* (Bugs = {"name"}); the design's own run plants none (Bugs = {}).
CONSTANT Bugs
Bug(name) == name \in Bugs
====
