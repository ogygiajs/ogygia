<script lang="ts">
	import type { Snippet } from 'svelte';
	let { body, tabs = [] }: { body?: Snippet; tabs?: { content: Snippet }[] } = $props();
</script>

{#if body}<div data-ic="body">{@render body()}</div>{/if}
{#each tabs as tab, i (i)}<div data-ic="tab">{@render tab.content()}</div>{/each}
