<script lang="ts">
	import '$lib/styles/widget.css';
	// The site's OWN ogygia nav, queried over the wire (bodies stripped). Section labels + hrefs are
	// ogygia-derived (the same `NavTree` the sidebar renders), so the homepage is on ogygia too.
	//
	// This island is rendered through a SYNCHRONOUS `{@render demo()}` (it's a `demo` snippet handed to
	// ShowcaseCard), which drops out of async render mode — so a top-level `await nav()` here throws
	// `await_invalid` and NO island-level boundary can restore async from below that point. `{#await}`
	// is its own async block that Svelte handles in sync render mode, so it works AND keeps this
	// widget's loading state LOCAL (a boundary with `pending` up the tree stays the author's choice).
	import { nav } from '$lib/docs.remote';
	import type { NavLeaf } from '@ogygia/content';

	// TOP-LEVEL AWAIT, deliberately: this island lives inside a `demo` snippet handed to ShowcaseCard,
	// so it renders through the portable-snippet path — whose server leg now threads the outer async
	// renderer (region-snippet.ts). This line is the regression canary for that machinery.
	const tree = await nav();
	const leaves = tree.flatMap((n) =>
		n.kind === 'group'
			? n.items
					.filter((i): i is NavLeaf => i.kind === 'leaf')
					.map((l) => ({ section: n.label, title: l.title, href: l.href }))
			: []
	);
	const shown = leaves.slice(0, 6);
	const count = leaves.length;
</script>

<div class="widget widget--wide content-peek">
	<div class="widget-head">
		<span class="widget-label">Content collection</span>
		<span class="widget-state">{count} pages</span>
	</div>
	<ul class="widget-list">
		{#each shown as e (e.href)}
			<li>
				<span class="widget-key">{e.section}</span>
				<a href={e.href}>{e.title}</a>
			</li>
		{/each}
	</ul>
	<p class="widget-meta">
		{count} pages · one <code>content()</code> collection · fetched over the wire
	</p>
</div>
