<script lang="ts">
	import type { Snippet } from 'svelte';

	let { body }: { body: Snippet } = $props();
</script>

<div data-hls="hole">{@render body()}</div>
