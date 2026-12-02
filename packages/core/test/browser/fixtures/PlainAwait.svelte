<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { RegionValue } from '../../../src/region.ts';

	let { of }: { of: Promise<RegionValue>; placeholder?: Snippet } = $props();
</script>

<p>{typeof (await of)}</p>
