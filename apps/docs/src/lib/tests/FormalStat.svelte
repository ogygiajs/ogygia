<script lang="ts">
	import type { FormalView } from './data.ts';

	/** The tests page's headline number for the formal models; nothing for a report without them. */
	let { view }: { view: FormalView | null } = $props();
</script>

{#if view}
	<div class="stat">
		<span class="n">{view.headline.n}</span>
		<span class="what">{view.headline.what}</span>
	</div>
{/if}
