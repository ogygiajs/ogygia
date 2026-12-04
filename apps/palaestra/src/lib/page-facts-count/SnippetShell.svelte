<script lang="ts">
	// A plain shell that hands its page's snippet on to a hole (the page-facts count lab): the
	// compiler makes the snippet live, so it crosses into the hole as code.
	import type { Snippet } from 'svelte';
	import SnippetHole from './SnippetHole.svelte' with { render: 'deferred', fetch: 'load' };
	let { extra }: { extra: Snippet } = $props();
</script>

<SnippetHole {extra} />
