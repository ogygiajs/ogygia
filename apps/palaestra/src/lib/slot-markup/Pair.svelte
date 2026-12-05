<script lang="ts">
	import type { Snippet } from 'svelte';
	let { children, aside }: { children?: Snippet; aside?: Snippet } = $props();
	let open = $state(true);
</script>

<div data-pair>
	<button data-pair-flip onclick={() => (open = !open)}>pair</button>
	{#if open}
		<div data-pair-main>{@render children?.()}</div>
		<aside data-pair-aside>{@render aside?.()}</aside>
	{/if}
</div>
