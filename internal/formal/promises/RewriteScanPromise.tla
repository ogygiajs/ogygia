---- MODULE RewriteScanPromise ----
\* What the rewrite's scan owes a streamed page, chunk by chunk, from the rewrite docs, the
\* rewrite's changelog and the JSDoc of packages/rewrite/src/scan.ts and
\* packages/core/src/open-elements.ts, with no mechanism. A matched element is found (rendered),
\* refused (left as ogygia rendered it, said with `rewrite_element_failed`), said split, or never
\* seen.
EXTENDS Prelude

\* The rewrite's changelog: "An element after a table the browser moved text out of is rewritten
\* again, instead of being refused for the rest of the page", and "a moved table's doubt ends when
\* that table closes". A matched element closed in the chunk it opened in, outside every comment,
\* that no such doubt reaches, is found.
Found(found, doubted, cut, hidden) == (~doubted /\ ~cut /\ ~hidden) => found

\* scan.ts, of what it refuses: "matched elements left as they are: the browser may read the
\* markup around them apart from the scan". open-elements.ts: a doubt is "the index of the table
\* the browser moved content out of, a doubt that ends when that table closes". A matched element
\* such a doubt reaches (on as it opens, begun while it is open, or on as it closes) is never
\* found.
NeverSureAndWrong(found, doubted) == doubted => ~found

\* The rewrite docs: "If a matched element opens in one chunk and closes in a later chunk ... ogygia
\* leaves it untouched so it renders in the browser instead, logging"; the changelog: "is now said as
\* split (`rewrite_element_split`, in dev) like any element its chunk ends inside". A matched element
\* a chunk boundary cuts is said split, and only such an element is.
Split(said_split, cut) == said_split <=> cut

\* The core changelog: "A comment the markup never closes, such as `<!--` or `<?x` near the end,
\* is now read as running to the end, as the browser reads it". scan.ts, of what one chunk leaves
\* open: "read again in front of the next chunk, so it reads as the browser does". A matched
\* element's tags written inside a comment are the comment's text: never found, refused or split.
Hidden(seen, hidden) == hidden => ~seen

\* scan.ts: "the chunk ends where a script may go: outside every region, matched element, template,
\* svg or math, and outside any tag, comment or raw text". A chunk said safe ends outside every
\* matched element and every comment.
Safe(safe, outside) == safe => outside
====
