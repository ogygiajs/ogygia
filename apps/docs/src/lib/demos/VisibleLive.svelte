<script lang="ts">
	import '$lib/styles/widget.css';

	let waves = $state(0);
	let wokeAt = $state('');

	$effect(() => {
		wokeAt = new Date().toLocaleTimeString();
	});
</script>

<div class={['widget', { 'widget--asleep': !wokeAt }]}>
	<div class="widget-head">
		<span class="widget-label">Visible island</span>
		<span class="widget-state">{wokeAt ? 'awake' : 'asleep'}</span>
	</div>
	<div class="widget-row">
		<span class="widget-value widget-value--time">{wokeAt || '--:--:--'}</span>
		<button type="button" onclick={() => (waves += 1)}>Wave · {waves}</button>
	</div>
	<p class="widget-meta">woke when it scrolled into view</p>
</div>
