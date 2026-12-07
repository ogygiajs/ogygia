<script lang="ts">
	// A live snippet a plain component forwards into a server region (e2e/hole-live-snippet.spec.ts).
	import { page } from '$app/state';
	import Forward from '$lib/hole-live-snippet/Forward.svelte';
</script>

<h1>hole live snippet</h1>
<Forward>
	{#snippet body()}<p data-hls="body">
			{(page.data.who as string | undefined) ?? 'no page data'}
		</p>{/snippet}
</Forward>
