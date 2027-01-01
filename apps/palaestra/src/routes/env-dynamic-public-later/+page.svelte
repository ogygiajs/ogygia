<script>
	// No island of this page reads env itself: one arrives in a server island's answer, and its link
	// preloads on hover a page whose island reads env at load.
	import DynamicPublicEnvHole from '$lib/DynamicPublicEnvHole.svelte' with { render: 'deferred' };
</script>

<h1>A region that reads Kit's dynamic public env, later</h1>
<DynamicPublicEnvHole>
	{#snippet ogygiaFallback()}<p data-env-hole-fallback>loading…</p>{/snippet}
</DynamicPublicEnvHole>
<a href="/env-dynamic-public-load" data-to-env-load data-sveltekit-preload-data="hover"
	>to the load page</a
>
