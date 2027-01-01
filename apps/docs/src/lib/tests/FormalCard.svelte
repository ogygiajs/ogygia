<script lang="ts">
	import type { FormalView } from './data.ts';

	/** The formal models' card in "How the testing works"; nothing for a report without them. */
	let { view }: { view: FormalView | null } = $props();
</script>

{#if view}
	<section>
		<h3>Proved by models</h3>
		<p>{view.card} How it works: <a href={view.href}>the formal models</a>.</p>
	</section>
{/if}
