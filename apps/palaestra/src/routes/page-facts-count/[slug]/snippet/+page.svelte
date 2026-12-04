<script lang="ts">
	// THE SNIPPET LAB (e2e/page-facts-count.spec.ts): a hole that reads the layout's key is handed a
	// live snippet that reads the page's. The snippet is code the hole's own tree does not hold, so
	// its lookup runs every load.
	import { page } from '$app/state';
	import SnippetShell from '$lib/page-facts-count/SnippetShell.svelte';
</script>

<h1>page facts snippet</h1>
<SnippetShell>
	{#snippet extra()}<p data-pfc="heavy">
			{(page.data.heavy as string | undefined) ?? 'no page data'}
		</p>{/snippet}
</SnippetShell>
