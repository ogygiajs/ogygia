<script lang="ts">
	import '$lib/styles/widget.css';

	const QUERY = '(max-width: 600px)';

	let width = $state(0);
	let matches = $state(false);
	let taps = $state(0);

	$effect(() => {
		const mq = window.matchMedia(QUERY);
		const sync = () => {
			width = window.innerWidth;
			matches = mq.matches;
		};
		sync();
		mq.addEventListener('change', sync);
		window.addEventListener('resize', sync);
		return () => {
			mq.removeEventListener('change', sync);
			window.removeEventListener('resize', sync);
		};
	});
</script>

<div class={['widget', { 'widget--asleep': !width }]}>
	<div class="widget-head">
		<span class="widget-label">Media island</span>
		<span class="widget-state">{width ? 'awake' : 'asleep'}</span>
	</div>
	<div class="widget-row">
		<span class="widget-value widget-value--time">{width ? `${width}px` : '----'}</span>
		<button type="button" disabled={!matches} onclick={() => (taps += 1)}>Tap · {taps}</button>
	</div>
	<p class="widget-meta">
		{width ? (matches ? 'matches' : 'no match now') : 'wakes on'}
		<code>{QUERY}</code>
	</p>
</div>
