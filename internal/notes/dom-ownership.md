# DOM ownership — one model for every ogygia DOM writer

## The model

INVARIANTS DOM-OWNERSHIP. Every region node has one owner (`foreign`, `region`, `page`, `static`, `walk`: the `Owner` type); every DOM writer asks owner_of() and obeys one table.

## Tests: the matrix, not the incidents

- **Unit, `owner_of`**: every owner, the precedence, nesting (a lake inside a slot inside a region).
- **Browser, writer × owner**: each writer (drift check, repair, live morph, morph root, drift-watch,
  raw swaps, attribute and class sync) against a fixture holding one node of each owner. Asserts node
  identity kept/patched per the table.
- **Every past incident as a row**: each incident the model fixed is a named test row.
- **The field case e2e**: an island with a custom element inside `{@html}`; its definition loads
  before the island wakes and adds P and Q around children A and B. Expect: no discard, no repair
  inside it, P A B Q with the same node identity, Svelte's walk past it unaffected. Variant: the same
  element with walked children → conflict event, island still hydrates.
- **Stamp tests**: the compiler stamps exactly the three shapes; a server-only attribute; the client
  template unchanged; the HTML byte cost on a large page (one attribute per opaque element).
