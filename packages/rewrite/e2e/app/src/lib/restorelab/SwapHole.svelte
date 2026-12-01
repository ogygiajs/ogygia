<script lang="ts">
	// THE RESTORE LAB's handoff hole: its answer holds a `<demo-swap>` whose component is defined by
	// the time the answer goes in.
	import type { Snippet } from 'svelte';
	let { ogygiaFallback }: { ogygiaFallback?: Snippet } = $props();
</script>

<demo-swap data-swap="hole">hole</demo-swap>
