<script lang="ts">
	import '$lib/styles/widget.css';

	let n = $state(0);
	let wokeAt = $state('');

	$effect(() => {
		wokeAt = new Date().toLocaleTimeString();
	});
</script>

<div class={['widget', { 'widget--asleep': !wokeAt }]}>
	<div class="widget-head">
		<span class="widget-label">Load island</span>
		<span class="widget-state">{wokeAt ? 'awake' : 'asleep'}</span>
	</div>
	<div class="widget-row">
		<span class="widget-value widget-value--time">{wokeAt || '--:--:--'}</span>
		<button type="button" onclick={() => (n += 1)}>Ping · {n}</button>
	</div>
	<p class="widget-meta">woke as the page loaded</p>
</div>
