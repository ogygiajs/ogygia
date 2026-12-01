<script lang="ts">
	// THE RESTORE LAB's handoff page (e2e/restore.spec.ts): a document host, a hole's host, and a router
	// navigation to a page with another, each planned og-handoff="replace".
	import SwapChrome from '$lib/restorelab/SwapChrome.svelte';
	import SwapCard from '$lib/restorelab/SwapCard.svelte' with { wake: 'load' };
	import SwapHole from '$lib/restorelab/SwapHole.svelte' with { render: 'deferred' };
</script>

<SwapChrome />
<h1>handoff lab</h1>
<SwapCard />
<SwapHole>
	{#snippet ogygiaFallback()}<p data-swap-fallback>loading the hole…</p>{/snippet}
</SwapHole>
<a href="/restore-lab/handoff-b" data-swap-go>to b</a>
