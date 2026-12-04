<script lang="ts">
	import '$lib/styles/widget.css';
	// `getBadge()` seeds the mounted region; clicking bump runs a COMMAND that mutates server state AND
	// returns the re-rendered region. That response is decoded into a frame write at the SAME address,
	// so the region morphs in place, with no follow-up region-endpoint fetch.
	import { onMount } from 'svelte';
	import { Region } from 'ogygia';
	import { getBadge, bumpBadge } from '$lib/demos/single-flight.remote';

	// Prerendered page: create the query in the browser only (a query can't run during prerender SSR).
	let badge = $state<ReturnType<typeof getBadge> | null>(null);
	let busy = $state(false);
	onMount(() => {
		badge = getBadge();
	});

	async function bump() {
		busy = true;
		try {
			await bumpBadge(); // one round trip: mutate + repaint
		} finally {
			busy = false;
		}
	}
</script>

<div class="widget widget--badge" data-single-flight>
	<div class="widget-head">
		<span class="widget-label">server badge</span>
		<span class="widget-state">{busy ? 'one round trip…' : 'server HTML'}</span>
	</div>
	<div class="widget-row">
		{#if badge?.current}
			<span class="widget-value"><Region of={badge.current} /></span>
		{:else}
			<p class="widget-wait" data-badge-pending><span class="widget-spinner"></span>connecting…</p>
		{/if}
		<button type="button" onclick={bump} disabled={busy}>
			{#if busy}<span class="widget-spinner"></span>{/if}Add one
		</button>
	</div>
	<p class="widget-meta">
		The command changes the count and returns the region in the same response, so there's no second
		fetch.
	</p>
</div>
