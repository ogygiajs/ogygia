<script lang="ts">
	// An island inside the snippet lab's hole: it renders the snippet the page handed down.
	import type { Snippet } from 'svelte';
	let { extra }: { extra: Snippet } = $props();
</script>

{@render extra()}
