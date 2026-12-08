<script lang="ts">
	import type { Snippet } from 'svelte';

	let { top }: { top?: Snippet } = $props();
</script>

<div data-shell>{@render top?.()}</div>
