<!--
@component
Search with no JavaScript: a GET form that sends the term as `q` (to the current URL unless given
an `action`), and the hits rendered on the server, counted, or a plain "no results" line. Nothing
is listed before a term. Mount it at `/search`, with the hits from `site.search(q)`:

```ts
// routes/search/+page.server.ts
export const prerender = false;
export const load = async ({ url }) => {
	const q = (url.searchParams.get('q') ?? '').trim();
	return { q, hits: q ? await site.search(q) : [] };
};
```
```svelte
<SearchPage q={data.q} hits={data.hits} />
```
-->
<script lang="ts">
	import { document_title, get_shell_context } from '../context.ts';
	import type { SearchHit } from '../search.ts';

	let {
		q = '',
		hits = [],
		title = 'Search',
		placeholder = 'Search the docs…',
		action
	}: {
		q?: string;
		hits?: SearchHit[];
		title?: string;
		placeholder?: string;
		/** Form GET target. Default: submit to the current URL (`/search?q=…`). */
		action?: string;
	} = $props();

	const shell = get_shell_context();
	const doc_title = $derived(document_title(title, shell));
</script>

<svelte:head>
	<title>{doc_title}</title>
</svelte:head>

<div class="og-article og-searchpage">
	<h1 class="og-title">{title}</h1>

	<form class="og-search-field og-searchpage-field" role="search" method="get" {action}>
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg
		>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			class="og-search-scene-input"
			type="search"
			name="q"
			value={q}
			{placeholder}
			aria-label={placeholder}
			autocomplete="off"
			autofocus
		/>
		<button class="og-searchpage-go" type="submit">Search</button>
	</form>

	{#if q}
		<p class="og-searchpage-count">
			{hits.length} result{hits.length === 1 ? '' : 's'} for “{q}”
		</p>
		{#if hits.length}
			<ul class="og-search-results og-searchpage-results">
				{#each hits as hit (hit.href)}
					<li>
						<a class="og-search-hit" href={hit.href}>
							<span class="og-search-hit-title"
								>{hit.title}{#if hit.heading}<span class="og-search-hit-heading">
										› {hit.heading}</span
									>{/if}</span
							>
							{#if hit.excerpt}<span class="og-search-hit-excerpt">{@html hit.excerpt}</span>{/if}
							<span class="og-search-hit-section">{hit.section}</span>
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="og-search-empty og-searchpage-empty">No results for “{q}”.</p>
		{/if}
	{/if}
</div>
