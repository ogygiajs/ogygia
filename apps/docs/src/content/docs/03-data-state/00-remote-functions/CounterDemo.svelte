<script lang="ts">
	import '$lib/styles/widget.css';
	import { onMount } from 'svelte';
	import { getCount, bump, reset } from '$lib/demos/counter.remote';

	// This doc page is prerendered, so a query cannot run during its SSR. Read it in the browser only
	// (onMount): the island hydrates, then fetches. `.current` stays put while a call is in flight.
	let c = $state<ReturnType<typeof getCount> | null>(null);
	let busy = $state(false);
	onMount(() => {
		c = getCount();
	});

	async function run(fn: () => Promise<number>) {
		busy = true;
		try {
			await fn(); // command mutates on the server…
			await c?.refresh(); // …then re-read so the value here updates.
		} finally {
			busy = false;
		}
	}
</script>

<div class="widget widget--counter" data-remote-counter>
	<div class="widget-head">
		<span class="widget-label">server count</span>
		<span class="widget-state">{busy ? 'saving…' : 'on the server'}</span>
	</div>
	<div class="widget-row">
		<strong class={['widget-value counter-value', { 'is-busy': busy }]}>{c?.current ?? '—'}</strong>
		<span class="counter-actions">
			<button type="button" onclick={() => run(bump)} disabled={busy}>+1</button>
			<button type="button" class="ghost" onclick={() => run(reset)} disabled={busy}>Reset</button>
		</span>
	</div>
	<p class="widget-meta">
		Every click is a real round trip. Open this page in two tabs, and the count is shared.
	</p>
</div>

<style>
	.counter-value {
		transition: opacity 140ms ease;
	}
	.counter-value.is-busy {
		opacity: 0.5;
	}
	.counter-actions {
		display: flex;
		gap: 0.5rem;
	}
	.counter-actions button.ghost {
		border-color: var(--rule);
		background: var(--paper);
		color: var(--ink);
	}
</style>
