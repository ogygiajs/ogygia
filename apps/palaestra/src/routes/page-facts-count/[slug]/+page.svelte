<script lang="ts">
	// THE PAGE-FACTS COUNT LAB (e2e/page-facts-count.spec.ts): three holes that load at once and read
	// `page.data`, one that loads at once and reads nothing, one that loads when seen and reads it.
	import LoadHole from '$lib/page-facts-count/LocaleHole.svelte' with {
		render: 'deferred',
		fetch: 'load'
	};
	import PlainHole from '$lib/page-facts-count/PlainHole.svelte' with {
		render: 'deferred',
		fetch: 'load'
	};
	import SeenHole from '$lib/page-facts-count/LocaleHole.svelte' with {
		render: 'deferred',
		fetch: 'visible'
	};
</script>

<h1>page facts count</h1>
<LoadHole n={1} />
<LoadHole n={2} />
<LoadHole n={3} />
<PlainHole label="plain" />
<SeenHole n={4}>
	{#snippet ogygiaFallback()}<p data-pfc-fallback>loading the hole…</p>{/snippet}
</SeenHole>
