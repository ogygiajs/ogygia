<script lang="ts">
	// A STATIC live partial (`partial: 'static'`) — ships no client JS. The server renders it fresh
	// each tick; the runtime morphs the new HTML into the existing DOM in place.
	let { n, at }: { n: number; at: string } = $props();
	const time = $derived(at.slice(11, 19));
</script>

<div class="live-tick">
	<strong class="live-tick-n">tick #{n}</strong>
	<span class="live-tick-at">{time} UTC</span>
</div>

<style>
	.live-tick {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.75rem 0.85rem;
		border: 1px solid var(--hair);
		background: var(--paper-2);
		color: var(--ink);
		font-variant-numeric: tabular-nums;
	}
	.live-tick-n {
		font: 650 1.6rem/1 var(--font-body);
		font-stretch: 78%;
		letter-spacing: -0.03em;
	}
	.live-tick-at {
		font: 400 0.75rem/1 var(--font-mono);
		color: var(--ink-3);
	}
</style>
