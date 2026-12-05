<script lang="ts">
	// THE TWO-NODE LAB (e2e/page-facts-count.spec.ts): two holes that load at once in one batch, one
	// reading the layout's key, one the page's: the batch's one lookup runs both loads.
	import LocaleHole from '$lib/page-facts-count/LocaleHole.svelte' with {
		render: 'deferred',
		fetch: 'load'
	};
	import HeavyHole from '$lib/page-facts-count/HeavyHole.svelte' with {
		render: 'deferred',
		fetch: 'load'
	};
</script>

<h1>page facts both</h1>
<LocaleHole n={1} />
<HeavyHole />
