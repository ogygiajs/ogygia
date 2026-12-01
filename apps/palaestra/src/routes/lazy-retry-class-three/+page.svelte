<script lang="ts">
	// THE SAME CLASS IN THE PAGE SEED AND IN TWO ISLANDS' OWN PROPS (e2e/lazy-chunk-retry.spec.ts,
	// #2289): when its module never loads, the page says it once for its seed, and each island whose
	// props hold it says its own failure: three lines.
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load' };
	import StampCounter from '$lib/StampCounter.svelte' with { wake: 'load' };
	import { RetryStamp } from '$lib/retry-stamp.svelte.ts';

	const first = new RetryStamp('props a');
	const second = new RetryStamp('props b');
</script>

<h1 data-static-shell>A class in the seed and in two islands' props</h1>

<StampFromAbove from="seed" label="seed" />
<StampCounter stamp={first} label="props-a" />
<StampCounter stamp={second} label="props-b" />
