<script lang="ts">
	// THE RESTORE LAB's handoff page b (e2e/restore.spec.ts): reached by a router navigation, its host
	// arrives when its component is defined already.
	import SwapChrome from '$lib/restorelab/SwapChrome.svelte';
</script>

<SwapChrome />
<h1 data-swap-page="b">handoff lab b</h1>
<demo-swap data-swap="nav">nav</demo-swap>
