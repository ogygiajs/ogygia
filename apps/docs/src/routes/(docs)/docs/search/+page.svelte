<script lang="ts">
	// The no-JS fallback the Shell's ⌘K trigger links to. Live search is the palette (a client island
	// over the static /docs/search.json); this prerendered page is the form entry point.
	import { SearchPage } from '@ogygia/content';
	import PageHead from '$lib/PageHead.svelte';
</script>

<PageHead title="Search" description="Search the ogygia docs." />

<SearchPage title="Search the docs" />
