<script lang="ts">
	// A hole whose tree reads the key the page's own load returns (the page-facts count lab).
	import { page } from '$app/state';
</script>

<p data-pfc="heavy">{(page.data.heavy as string | undefined) ?? 'no page data'}</p>
