<script lang="ts">
	import '$lib/styles/widget.css';

	let waited = $state('');
	let clock = $state('--:--:--');

	$effect(() => {
		waited = `${Math.round(performance.now())}ms`;
		clock = new Date().toLocaleTimeString();
		const tick = setInterval(() => {
			clock = new Date().toLocaleTimeString();
		}, 1000);
		return () => clearInterval(tick);
	});
</script>

<div class={['widget', { 'widget--asleep': !waited }]}>
	<div class="widget-head">
		<span class="widget-label">Idle island</span>
		<span class="widget-state">{waited ? 'awake' : 'asleep'}</span>
	</div>
	<div class="widget-row">
		<span class="widget-value widget-value--time">{clock}</span>
	</div>
	<p class="widget-meta">
		{waited ? `woke ${waited} into the page, once idle` : 'waits for an idle moment'}
	</p>
</div>
