<script lang="ts">
	// THE BUILD-ANSWER LAB (e2e/page-facts-count.spec.ts): a hole that reads nothing of the page
	// (it imports a barrel that also re-exports a page reader), and one that loads on its own and
	// reads the locale through it.
	import FormatHole from '$lib/page-facts-count/answer/FormatHole.svelte' with {
		render: 'deferred',
		fetch: 'load'
	};
	import LocaleBarrelHole from '$lib/page-facts-count/answer/LocaleBarrelHole.svelte' with {
		render: 'deferred',
		fetch: 'visible'
	};
</script>

<h1>page facts answer</h1>
<FormatHole n={1} />
<LocaleBarrelHole>
	{#snippet ogygiaFallback()}<p data-pfa-fallback>loading the hole…</p>{/snippet}
</LocaleBarrelHole>
