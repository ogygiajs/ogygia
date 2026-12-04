<script lang="ts">
	// A hole whose own tree reads the layout's key, and hands a snippet its page gave it to an island
	// (the page-facts count lab).
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import SnippetIsland from './SnippetIsland.svelte' with { wake: 'load' };
	let { extra }: { extra: Snippet } = $props();
</script>

<p data-pfc="locale">{(page.data.locale as string | undefined) ?? 'no page data'}</p>
<SnippetIsland {extra} />
