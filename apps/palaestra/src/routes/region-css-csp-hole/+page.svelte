<script lang="ts">
	import InlineCssHole from '$lib/InlineCssHole.svelte' with { render: 'deferred' };
</script>

<h1>A deferred region whose inlined sheet arrives after the page's policy</h1>
<InlineCssHole>
	{#snippet ogygiaFallback()}<p data-inline-css-fallback>loading…</p>{/snippet}
</InlineCssHole>

<a href="/region-css-csp/self" data-to-csp-styled>a page whose island sheet is kept</a>
