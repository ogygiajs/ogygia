<script lang="ts">
	// A counter that reads a transportable class from above it, never from its props: the page's
	// context root (`from="context"`), the page seed (`from="seed"`), or nothing (`from="none"`, an
	// island beside a reader). It imports the class only as a type, so its wake loads the class's
	// module first (e2e/lazy-chunk-retry.spec.ts, #2289). It shows the seed's `round` too, so a
	// navigation or a refresh that brings a new seed shows in it.
	import { getContext } from 'svelte';
	import { page } from '$app/state';
	import type { RetryStamp } from './retry-stamp.svelte.ts';

	let { from, label }: { from: 'context' | 'seed' | 'none'; label: string } = $props();
	const provided =
		from === 'context' ? getContext<RetryStamp | undefined>('retry-stamp') : undefined;
	const data = $derived(page.data as { stamp?: RetryStamp; round?: string });
	const stamp = $derived(from === 'seed' ? data.stamp : provided);
	let count = $state(0);
</script>

<div class="island" data-stamp-counter={label}>
	<strong>{label}</strong>:
	<button onclick={() => (count += 1)}
		>count is {count}, round {data.round ?? '-'}, {from === 'none'
			? 'reads none'
			: stamp
				? stamp.stamp_text()
				: 'no stamp'}</button
	>
</div>
