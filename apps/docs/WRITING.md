# Writing the ogygia docs

How the pages under `src/content/docs/` are written. Read this before you add or change a page.

## Who it's for

A SvelteKit developer who has never heard of ogygia, and the same developer six months later looking
up one detail. Every page serves both: the first screen says what the thing is and why you'd want it,
the rest is complete enough that nobody has to read the source.

## The voice

Write it the way the author would explain it out loud to a friend who codes: plain, warm, direct,
and exact. Docs, not a blog post, so no jokes and no opinions about other tools, but a person wrote
it.

- Plain words, contractions ("you'd", "doesn't"), short and medium sentences mixed.
- Say what happens, in order: what you write, what ogygia does with it, what the browser gets.
- Talk to the reader ("you mark the import"), not about "the user" or "developers".
- One idea per paragraph. Lead with the point, then the detail.
- Be exact: real option names, real defaults, real file paths, real error codes. A vague sentence is
  worse than none.

Cut these on sight (they read as written by a machine, not a person):

- Stacked fragments: "Fast. Small. Reliable." / "No store, no event bus."
- Mirrored pairs and "X, yet Y": "simple, yet powerful".
- A colon that sets up a reveal: "The trick: …", "The catch: …".
- Telling the reader how to feel: "the magic", "here's the thing", "it's not X, it's Y".
- Puffed-up words: "seamless", "robust", "powerful", "effortless", "game-changing", "blazing".
- Grand closers that repeat the paragraph.
- Em dashes. Use a comma, a colon for a list, or a new sentence.

Keep: plain facts, numbers, and every real API name exactly as it is.

## Page shape

1. **Title**: the short, standard name a web developer already uses for the topic ("Client islands",
   "Sidebar", "Search", "Versioning and i18n", "Theming", "Sitemap and RSS", "Link checking").
   Two to four words, a noun phrase, no sentence. The title is also the sidebar label, so it must
   scan in a list. Lowercase is done by the site's CSS; write normal case.
2. **Summary** (frontmatter): one or two sentences that answer "what is this and why would I use it".
   It shows under the title and in search.
3. **Opening paragraphs**: the problem, then the idea, then the smallest working example.
4. **Sections** (`##`): one task or concept each, named with the conventional term a developer
   would look for in a table of contents ("Props", "Caching", "Fallbacks", "Error handling",
   "Prerendering"). Short noun phrases, not sentences. The words under the heading do the
   explaining. `###` for parts of a section.
   Headings get their anchor from their text (an `###`'s is scoped under its parent,
   `parent-child`, on purpose), so write `{#id}` only to keep an old anchor working after a
   rename. One exception: a package overview's standard sections keep the same short ids in
   every section (`{#install}`, `{#how}`, `{#with-others}`, `{#map}`, `{#moved}`), so links
   between packages can name them the same way.
5. **Edge cases and limits**: what doesn't work, what errors you'll see and what to do about them.
   Link the error page (`/e/<code>`) when a message code exists.
6. **Related**: the frontmatter `related:` list for "keep reading".

## Code examples

The site lays a page out in pairs: each `##` section's words on the left and its top-level code
examples on the right (examples nested in a list or a component stay with the words). So:

- Introduce every example in the words of its own section, before the next `##`.
- Every example is complete enough to paste: imports included, file name in the fence
  (` ```svelte title=src/routes/+page.svelte `).
- Prefer two short examples to one long one. Mark the line that matters with the `+++…+++` inline mark.
- Examples must be correct for the current code. Check the package's source and tests when in doubt.

## Names and addresses

- A page's address comes from its folder (`01-regions/01-client-islands` → `/docs/regions/client-islands`).
- Renaming or moving a page changes its address: add a `308` line to `apps/docs/_redirects` for the
  old address and its `.md` twin, like the lines already there.
- Public names say region, not island, where the API does (`Region`, `region()`); "island" is fine
  for the concept in prose.
- No customer, employer, vendor or product names. Use stand-ins: "a CMS page", `example.com`.

## Before you're done

- Every page you touched loads at `http://localhost:5191/docs/…` with no error.
- Links between pages work (`pnpm --filter docs check:links` when the dev server is up).
- `pnpm exec oxfmt` on the files you touched.
