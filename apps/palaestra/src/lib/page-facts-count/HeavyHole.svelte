<script lang="ts">
	// A hole whose tree reads the key the page's own load returns (the page-facts count lab).
	import { page } from '$app/state';
	const data = page.data as { heavy?: string };
</script>

<p data-pfc="heavy">{data.heavy ?? 'no page data'}</p>
