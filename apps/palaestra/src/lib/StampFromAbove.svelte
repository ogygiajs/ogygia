<script lang="ts">
	// A counter that reads a transportable class from above it, never from its props: the page's
	// context root (`from="context"`) or the page seed (`from="seed"`). It imports the class only as
	// a type, so its wake loads the class's module first (e2e/lazy-chunk-retry.spec.ts, #2289).
	import { getContext } from 'svelte';
	import { page } from '$app/state';
	import type { RetryStamp } from './retry-stamp.svelte.ts';

	let { from, label }: { from: 'context' | 'seed'; label: string } = $props();
	const stamp =
		from === 'context'
			? getContext<RetryStamp | undefined>('retry-stamp')
			: (page.data as { stamp?: RetryStamp }).stamp;
	let count = $state(0);
</script>

<div class="island" data-stamp-counter={label}>
	<strong>{label}</strong>:
	<button onclick={() => (count += 1)}
		>count is {count}, {stamp ? stamp.stamp_text() : 'no stamp'}</button
	>
</div>
