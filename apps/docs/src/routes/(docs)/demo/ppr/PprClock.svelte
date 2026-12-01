<script lang="ts">
	import type { Fallback } from 'ogygia';
	// A deferred server island (the hole). Its HTML is rendered when the hole FETCHES — per request,
	// not baked into the static shell. So this timestamp is fresh on every reload, proving the hole
	// is dynamic while the shell around it is a frozen static file. `Fallback` declares the reserved
	// `ogygiaFallback` slot so svelte-check accepts the fallback snippet at the call site.
	let { ogygiaFallback }: Fallback = $props();
	const at = new Date().toLocaleTimeString();
</script>

<div class="widget" data-ppr-hole>
	<div class="widget-head">
		<span class="widget-label">Hole</span>
		<span class="widget-state">server HTML</span>
	</div>
	<span class="widget-value widget-value--time">{at}</span>
	<p class="widget-meta">fetched per request · new every reload</p>
</div>
