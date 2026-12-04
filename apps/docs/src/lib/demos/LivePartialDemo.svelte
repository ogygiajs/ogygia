<script lang="ts">
	// Island host for the live-partial showcase. It never imports LiveTick — it paints whatever the
	// live query streams. `.current` holds the latest tick; `<Region>` swaps it in (no fetch) and
	// morphs each subsequent tick in place. ↻ reconnects the stream: the server starts its generator
	// again, so the count goes back to #1 with a fresh time.
	import '$lib/styles/widget.css';
	import { onMount } from 'svelte';
	import { Region } from 'ogygia';
	import { liveTick } from './live.remote';

	// Start the live stream in the browser only, so this demo is safe on prerendered doc pages too
	// (a live query can't run during prerender SSR). The homepage keeps working unchanged.
	let tick = $state<ReturnType<typeof liveTick> | null>(null);
	let reconnecting = $state(false);
	onMount(() => {
		tick = liveTick();
	});

	async function reconnect() {
		if (!tick || reconnecting) return;
		reconnecting = true;
		try {
			await tick.reconnect();
		} finally {
			reconnecting = false;
		}
	}

	const waiting = $derived(!tick?.current || reconnecting);
</script>

<div class="widget widget--wide live-demo">
	<div class="widget-head">
		<span class="widget-label">Live region</span>
		<button
			type="button"
			class="widget-reload"
			aria-label="Reconnect the stream"
			title="Reconnect the stream"
			aria-busy={waiting}
			disabled={!tick}
			onclick={reconnect}
		>
			{#if waiting}<span class="widget-spinner"></span>{:else}↻{/if}
		</button>
	</div>
	{#if tick?.current}
		<Region of={tick.current} />
	{:else}
		<p class="widget-wait"><span class="widget-spinner"></span>connecting…</p>
	{/if}
	<p class="widget-meta">server pushes rendered HTML · no client data code · ↻ reconnects</p>
</div>
