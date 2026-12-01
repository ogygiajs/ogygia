<script lang="ts">
	// THE SAME CLASS IN THE PAGE SEED AND IN AN ISLAND'S OWN PROPS (e2e/lazy-chunk-retry.spec.ts,
	// #2289): when its module never loads, the page says it once for its seed, and the island whose
	// props hold it says its own failure: two results, said once each.
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load' };
	import StampCounter from '$lib/StampCounter.svelte' with { wake: 'load' };
	import { RetryStamp } from '$lib/retry-stamp.svelte.ts';

	const stamp = new RetryStamp('props');
</script>

<h1 data-static-shell>A class in the seed and in an island's props</h1>

<StampFromAbove from="seed" label="seed" />
<StampCounter {stamp} label="props" />
