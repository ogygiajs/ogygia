<script lang="ts">
	import '$lib/styles/widget.css';
	import { hydratedBy } from 'ogygia';

	const by = hydratedBy();
	let clicks = $state(0);
	let wokeAt = $state('');

	$effect(() => {
		wokeAt = new Date().toLocaleTimeString();
	});
</script>

<div class={['widget', { 'widget--asleep': !wokeAt }]} data-interaction-widget>
	<div class="widget-head">
		<span class="widget-label">Interaction island</span>
		<span class="widget-state">{wokeAt ? 'awake' : 'asleep'}</span>
	</div>
	<div class="widget-row">
		<span class="widget-value">{clicks}</span>
		<button type="button" onclick={() => (clicks += 1)}>Poke</button>
	</div>
	<p class="widget-meta">
		{#if !wokeAt}
			no JavaScript yet · your first press wakes it
		{:else if by === 'interaction'}
			woke at {wokeAt} on your press · the click was replayed
		{:else}
			woke at {wokeAt}
		{/if}
	</p>
</div>
