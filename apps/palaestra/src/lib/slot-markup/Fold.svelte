<script lang="ts">
	import type { Snippet } from 'svelte';
	let { name, children }: { name: string; children?: Snippet } = $props();
	let open = $state(true);
</script>

<div data-fold={name}>
	<button data-fold-flip={name} onclick={() => (open = !open)}>{name}</button>
	{#if open}<div data-fold-body={name}>{@render children?.()}</div>{/if}
</div>
