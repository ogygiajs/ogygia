<script lang="ts">
	import '$lib/styles/widget.css';
	import type { Fallback } from 'ogygia';

	let { salutation = 'Aloha', delay = 0 }: Fallback<{ salutation?: string; delay?: number }> =
		$props();

	// svelte-ignore state_referenced_locally
	if (delay > 0) await new Promise((r) => setTimeout(r, delay));
	const at = new Date().toLocaleTimeString();
	const name = 'voyager';
</script>

<div class="widget widget--greeting" data-server-greeting>
	<div class="widget-head">
		<span class="widget-label">Server island</span>
		<span class="widget-state">server HTML</span>
	</div>
	<strong class="widget-title">{salutation}, {name}</strong>
	<p class="widget-meta">Rendered on the server at {at}</p>
</div>
