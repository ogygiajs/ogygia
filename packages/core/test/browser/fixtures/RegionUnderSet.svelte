<script lang="ts">
	import { untrack } from 'svelte';
	import Region from '../../../src/Region.svelte';
	let { setup, regions }: { setup?: () => void; regions: Record<string, unknown>[] } = $props();
	untrack(() => setup?.());
	let shown = $state.raw(untrack(() => regions));
	/** Swaps the regions it shows, as an app reassigning its held values does. */
	export const set = (next: Record<string, unknown>[]): void => {
		shown = next;
	};
</script>

{#each shown as r, i (i)}<Region {...r} />{/each}
